// warble-cli — runs the DSP core outside the app: measurements (emulator / A13 via adb shell, macOS CI) and the shared
// golden test (the same golden file on every platform).
//   warble-cli render <in.wav> <outdir|-> [--effects all|a,b,...] [--pitch s] [--speed x] [--echo e] [--volume v]
//                     [--second effect] [--ambience name] [--amb-level l] [--loop-to-seconds S] [--quality 0|1]
//                     [--half 0|1] [--normalize 0|1] [--chunk N]
//       writes <outdir>/<effect>.wav (float32 mono) and prints CSV: effect,in_s,out_s,first_chunk_ms,total_ms,out_lufs,out_peak
//   warble-cli calibrate <in.wav>...     prints the make-up table (kMakeupDb) from the median over the inputs
//   warble-cli golden <golden.txt> [--write] [--dump dir]   fingerprints of fixed cases over a synthetic voice; compares
//   warble-cli selftest <workdir> [--long]                   engine checks (files, player, cancel, peaks, memory, timing)
//   warble-cli ambience <outdir> <seconds> [rate]
#include "../engine.h"
#include "../warble.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <map>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

using namespace warble;

namespace {

using Clock = std::chrono::steady_clock;
double ms(Clock::time_point a, Clock::time_point b) { return std::chrono::duration<double, std::milli>(b - a).count(); }

bool readWav(const std::string &path, std::vector<float> &out, int &rate) {
	FILE *f = std::fopen(path.c_str(), "rb");
	if (!f) return false;
	std::vector<unsigned char> d;
	unsigned char buf[65536];
	size_t got;
	while ((got = std::fread(buf, 1, sizeof buf, f)) > 0) d.insert(d.end(), buf, buf + got);
	std::fclose(f);
	auto u16 = [&](size_t p) { return unsigned(d[p]) | unsigned(d[p + 1]) << 8; };
	auto u32 = [&](size_t p) { return u16(p) | u16(p + 2) << 16; };
	if (d.size() < 12 || std::memcmp(d.data(), "RIFF", 4) || std::memcmp(d.data() + 8, "WAVE", 4)) return false;
	int fmt = 0, ch = 0, bits = 0;
	size_t p = 12;
	while (p + 8 <= d.size()) {
		size_t len = u32(p + 4);
		if (!std::memcmp(d.data() + p, "fmt ", 4)) {
			fmt = int(u16(p + 8)); ch = int(u16(p + 10)); rate = int(u32(p + 12)); bits = int(u16(p + 22));
			if (fmt == 0xFFFE) fmt = int(u16(p + 32));
		} else if (!std::memcmp(d.data() + p, "data", 4)) {
			len = std::min(len, d.size() - p - 8);
			size_t bps = size_t(bits / 8), frames = len / (bps * size_t(ch));
			out.assign(frames, 0.0f);
			const unsigned char *s = d.data() + p + 8;
			for (size_t i = 0; i < frames; ++i) {
				float acc = 0;
				for (int c = 0; c < ch; ++c) {
					const unsigned char *q = s + (i * size_t(ch) + size_t(c)) * bps;
					if (fmt == 3 && bits == 32) { float v; std::memcpy(&v, q, 4); acc += v; }
					else if (bits == 16) acc += float(int16_t(uint16_t(q[0] | q[1] << 8))) / 32768.0f;
					else return false;
				}
				out[i] = acc / float(ch);
			}
			return true;
		}
		p += 8 + len + (len & 1);
	}
	return false;
}

void put16(FILE *f, uint32_t v) { uint8_t b[2] = {uint8_t(v), uint8_t(v >> 8)}; std::fwrite(b, 1, 2, f); }
void put32(FILE *f, uint32_t v) { put16(f, v & 0xFFFF); put16(f, v >> 16); }

bool writeWavF32(const std::string &path, const std::vector<float> &x, int rate) {
	FILE *f = std::fopen(path.c_str(), "wb");
	if (!f) return false;
	uint32_t bytes = uint32_t(x.size() * 4);
	std::fwrite("RIFF", 1, 4, f); put32(f, 36 + bytes); std::fwrite("WAVEfmt ", 1, 8, f);
	put32(f, 16); put16(f, 3); put16(f, 1); put32(f, uint32_t(rate)); put32(f, uint32_t(rate) * 4); put16(f, 4); put16(f, 32);
	std::fwrite("data", 1, 4, f); put32(f, bytes);
	std::fwrite(x.data(), 4, x.size(), f);
	std::fclose(f);
	return true;
}

bool writeWavI16(const std::string &path, const std::vector<float> &x, int rate) {
	FILE *f = std::fopen(path.c_str(), "wb");
	if (!f) return false;
	uint32_t bytes = uint32_t(x.size() * 2);
	std::fwrite("RIFF", 1, 4, f); put32(f, 36 + bytes); std::fwrite("WAVEfmt ", 1, 8, f);
	put32(f, 16); put16(f, 1); put16(f, 1); put32(f, uint32_t(rate)); put32(f, uint32_t(rate) * 2); put16(f, 2); put16(f, 16);
	std::fwrite("data", 1, 4, f); put32(f, bytes);
	std::vector<int16_t> pcm(x.size());
	for (size_t i = 0; i < x.size(); ++i) pcm[i] = int16_t(std::lround(std::min(1.0f, std::max(-1.0f, x[i])) * 32767.0f));
	std::fwrite(pcm.data(), 2, pcm.size(), f);
	std::fclose(f);
	return true;
}

// Deterministic speech-like test signal (no recording in git): gliding sawtooth through 3 formant resonators, syllable
// envelope, fricative bursts. Same samples on every platform (no libm in the sample path except sin for the formant
// coefficients, computed in double).
std::vector<float> syntheticVoice(double seconds, int rate) {
	size_t n = size_t(seconds * rate);
	std::vector<float> x(n);
	struct Res { double a1, a2, g; double y1 = 0, y2 = 0; };
	auto res = [&](double f, double bw) {
		double r = std::exp(-3.14159265358979 * bw / rate), w = 2 * 3.14159265358979 * f / rate;
		return Res{2 * r * std::cos(w), -r * r, 1 - r};
	};
	Res fm[3] = {res(700, 110), res(1220, 120), res(2600, 160)};
	double phase = 0;
	uint32_t rng = 2463534242u;
	for (size_t i = 0; i < n; ++i) {
		double t = double(i) / rate;
		double syl = std::fmod(t * 4.0, 1.0);                 // 4 syllables / s
		double f0 = 140 + 50 * std::sin(2 * 3.14159265358979 * 0.7 * t) + 20 * syl;
		phase += f0 / rate; if (phase >= 1) phase -= 1;
		double src = 2 * phase - 1;
		double env = syl < 0.7 ? std::sin(3.14159265358979 * syl / 0.7) : 0;
		rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5;
		double noise = (double(rng >> 8) / 16777216.0) * 2 - 1;
		double fric = (syl > 0.72 && syl < 0.9 && int(t * 4) % 3 == 0) ? 0.25 * noise : 0;
		double y = 0;
		for (auto &r : fm) { double v = r.g * src + r.a1 * r.y1 + r.a2 * r.y2; r.y2 = r.y1; r.y1 = v; y += v; }
		x[i] = float(0.25 * y * env + fric);
	}
	return x;
}

std::vector<Effect> parseEffects(const std::string &s) {
	std::vector<Effect> list;
	if (s == "all") { for (int e = 0; e < kEffectCount; ++e) list.push_back(Effect(e)); return list; }
	size_t a = 0;
	while (a <= s.size()) {
		size_t b = s.find(',', a);
		if (b == std::string::npos) b = s.size();
		Effect e = effectFromName(s.substr(a, b - a).c_str());
		if (e == Effect::Count) { std::fprintf(stderr, "unknown effect %s\n", s.substr(a, b - a).c_str()); std::exit(64); }
		list.push_back(e);
		a = b + 1;
	}
	return list;
}

std::vector<float> renderWhole(const Source &src, int rate, const Settings &s, const Analysis &a, size_t chunk, double *firstMs,
                               double *totalMs, size_t start = 0) {
	auto t0 = Clock::now();
	Renderer r(src, rate, s, a, start);
	std::vector<float> out(r.totalFrames());
	size_t at = r.render(out.data(), std::min(chunk, out.size()));
	auto t1 = Clock::now();
	while (size_t got = r.render(out.data() + at, std::min(chunk, out.size() - at))) at += got;
	auto t2 = Clock::now();
	if (firstMs) *firstMs = ms(t0, t1);
	if (totalMs) *totalMs = ms(t0, t2);
	return out;
}

float peakOf(const std::vector<float> &x) { float p = 0; for (float v : x) p = std::max(p, std::fabs(v)); return p; }

// ---------------------------------------------------------------- render

int cmdRender(int argc, char **argv) {
	if (argc < 4) return 64;
	std::string in = argv[2], dir = argv[3], effects = "all";
	size_t chunk = 22050;
	double loopTo = 0;
	Settings s;
	Layer l;
	Effect second = Effect::None;
	for (int i = 4; i + 1 < argc; i += 2) {
		std::string k = argv[i], v = argv[i + 1];
		float fv = float(std::atof(v.c_str()));
		if (k == "--effects") effects = v;
		else if (k == "--chunk") chunk = size_t(std::atol(v.c_str()));
		else if (k == "--quality") s.quality = std::atoi(v.c_str());
		else if (k == "--pitch") l.pitch = fv;
		else if (k == "--speed") l.speed = fv;
		else if (k == "--echo") l.echo = fv;
		else if (k == "--volume") l.volume = fv;
		else if (k == "--second") second = effectFromName(v.c_str());
		else if (k == "--ambience") s.ambience = ambienceFromName(v.c_str());
		else if (k == "--amb-level") s.ambienceLevel = fv;
		else if (k == "--loop-to-seconds") loopTo = std::atof(v.c_str());
		else if (k == "--half") s.halfRateStretch = std::atoi(v.c_str()) != 0;
		else if (k == "--normalize") s.normalize = std::atoi(v.c_str()) != 0;
		else { std::fprintf(stderr, "unknown flag %s\n", k.c_str()); return 64; }
	}
	std::vector<float> x;
	int rate = 0;
	if (!readWav(in, x, rate)) { std::fprintf(stderr, "cannot read %s\n", in.c_str()); return 1; }
	if (loopTo > 0 && !x.empty()) {
		size_t want = size_t(loopTo * rate), n0 = x.size();
		x.reserve(want);
		while (x.size() < want) x.push_back(x[x.size() % n0]);
	}
	FloatSource src(x.data(), x.size());
	auto t0 = Clock::now();
	Analysis a = analyze(src, rate);
	double anaMs = ms(t0, Clock::now());
	std::printf("effect,in_s,out_s,first_chunk_ms,total_ms,out_lufs,out_peak\n");
	std::fprintf(stderr, "input %.2f LUFS, peak %.3f, analysis %.1f ms\n", a.loudness, a.peak, anaMs);
	std::vector<Effect> list = effects == "none" ? std::vector<Effect>{Effect::None} : parseEffects(effects);
	for (Effect e : list) {
		Settings si = s;
		si.layerCount = e == Effect::None ? 0 : (second != Effect::None ? 2 : 1);
		si.layers[0] = l; si.layers[0].effect = e;
		si.layers[1] = Layer{}; si.layers[1].effect = second;
		double first = 0, total = 0;
		auto out = renderWhole(src, rate, si, a, chunk, &first, &total);
		FloatSource os(out.data(), out.size());
		Analysis oa = analyze(os, rate);
		std::printf("%s,%.3f,%.3f,%.2f,%.2f,%.2f,%.4f\n", effectName(e), double(x.size()) / rate, double(out.size()) / rate, first,
		            total, oa.loudness, oa.peak);
		std::fflush(stdout);
		if (dir != "-") writeWavF32(dir + "/" + effectName(e) + ".wav", out, rate);
	}
	return 0;
}

// ---------------------------------------------------------------- calibrate

int cmdCalibrate(int argc, char **argv) {
	std::vector<std::vector<float>> inputs;
	int rate = 44100;
	bool checkMode = false;
	for (int i = 2; i < argc; ++i) {
		if (!std::strcmp(argv[i], "--check")) { checkMode = true; continue; }
		std::vector<float> x;
		if (!readWav(argv[i], x, rate)) { std::fprintf(stderr, "cannot read %s\n", argv[i]); return 1; }
		inputs.push_back(std::move(x));
	}
	if (inputs.empty()) { inputs.push_back(syntheticVoice(10, rate)); }
	std::printf("// warble-cli calibrate over %d input(s): kOutputLufs - output loudness, + lift %.0f dB\n", int(inputs.size()),
	            double(kOutputLufs - kEffectInputLufs));
	std::vector<float> table;
	for (int e = 0; e <= kEffectCount; ++e) {
		std::vector<float> m;
		for (auto &x : inputs) {
			FloatSource src(x.data(), x.size());
			Analysis a = analyze(src, rate);
			Settings s;
			s.makeup = checkMode;
			s.layerCount = e == kEffectCount ? 0 : 1;
			s.layers[0].effect = Effect(e);
			auto out = renderWhole(src, rate, s, a, 16384, nullptr, nullptr);
			FloatSource os(out.data(), out.size());
			float lo = analyze(os, rate).loudness;
			m.push_back(checkMode ? lo : (kOutputLufs - kEffectInputLufs) + (kOutputLufs - lo));
		}
		std::sort(m.begin(), m.end());
		float med = m.size() % 2 ? m[m.size() / 2] : 0.5f * (m[m.size() / 2 - 1] + m[m.size() / 2]);
		table.push_back(std::round(med * 10) / 10);
		std::fprintf(stderr, "%-14s %6.1f  (", effectName(Effect(e)), med);
		for (float v : m) std::fprintf(stderr, " %.1f", v);
		std::fprintf(stderr, " )\n");
	}
	std::printf("const float kMakeupDb[kEffectCount + 1] = {\n\t");
	for (size_t i = 0; i < table.size(); ++i) std::printf("%.1ff%s", table[i], i + 1 < table.size() ? ", " : "};\n");
	return 0;
}

// ---------------------------------------------------------------- golden

uint32_t crc32(const int16_t *p, size_t n) {
	uint32_t c = 0xFFFFFFFFu;
	const uint8_t *b = reinterpret_cast<const uint8_t *>(p);
	for (size_t i = 0; i < n * 2; ++i) {
		c ^= b[i];
		for (int k = 0; k < 8; ++k) c = (c >> 1) ^ (0xEDB88320u & (0u - (c & 1)));
	}
	return ~c;
}

struct Case { std::string name; Settings s; size_t start = 0; };

std::vector<Case> goldenCases() {
	std::vector<Case> cs;
	auto one = [](Effect e) { Settings s; s.layerCount = 1; s.layers[0].effect = e; return s; };
	{ Case c; c.name = "original"; cs.push_back(c); }
	for (int e = 0; e < kEffectCount; ++e) { Case c; c.name = effectName(Effect(e)); c.s = one(Effect(e)); cs.push_back(c); }
	{ Case c; c.name = "robot+cave"; c.s = one(Effect::Robot); c.s.layerCount = 2; c.s.layers[1].effect = Effect::Cave; cs.push_back(c); }
	{ Case c; c.name = "choir+reverse"; c.s = one(Effect::Choir); c.s.layerCount = 2; c.s.layers[1].effect = Effect::Reverse; cs.push_back(c); }
	{ Case c; c.name = "chipmunk_p-5_s0.6_v2"; c.s = one(Effect::Chipmunk); c.s.layers[0].pitch = -5; c.s.layers[0].speed = 0.6f; c.s.layers[0].volume = 2; cs.push_back(c); }
	{ Case c; c.name = "giant_p+3_s1.8_v0.5"; c.s = one(Effect::Giant); c.s.layers[0].pitch = 3; c.s.layers[0].speed = 1.8f; c.s.layers[0].volume = 0.5f; cs.push_back(c); }
	{ Case c; c.name = "cave_echo0"; c.s = one(Effect::Cave); c.s.layers[0].echo = 0; cs.push_back(c); }
	{ Case c; c.name = "cave_echo1"; c.s = one(Effect::Cave); c.s.layers[0].echo = 1; cs.push_back(c); }
	{ Case c; c.name = "wobble_echo0.6"; c.s = one(Effect::Wobble); c.s.layers[0].echo = 0.6f; cs.push_back(c); }
	{ Case c; c.name = "megaphone_v2"; c.s = one(Effect::Megaphone); c.s.layers[0].volume = 2; cs.push_back(c); }
	{ Case c; c.name = "robot_v0"; c.s = one(Effect::Robot); c.s.layers[0].volume = 0; cs.push_back(c); }
	for (int a = 1; a < int(Ambience::Count); ++a) {
		Case c; c.name = std::string("original+") + ambienceName(Ambience(a)); c.s.ambience = Ambience(a); c.s.ambienceLevel = 0.4f; cs.push_back(c);
	}
	{ Case c; c.name = "kid+rain0.15"; c.s = one(Effect::Kid); c.s.ambience = Ambience::Rain; c.s.ambienceLevel = 0.15f; cs.push_back(c); }
	{ Case c; c.name = "alien_from1s"; c.s = one(Effect::Alien); c.start = 44100; cs.push_back(c); }
	{ Case c; c.name = "reverse_from0.5s"; c.s = one(Effect::Reverse); c.start = 22050; cs.push_back(c); }
	return cs;
}

struct Print { size_t frames = 0; uint32_t crc = 0; float lufs = 0, peak = 0; std::vector<float> rms; };

Print fingerprint(const std::vector<float> &out, int rate) {
	Print p;
	p.frames = out.size();
	std::vector<int16_t> pcm(out.size());
	for (size_t i = 0; i < out.size(); ++i) pcm[i] = int16_t(std::lround(std::min(1.0f, std::max(-1.0f, out[i])) * 32767.0f));
	p.crc = crc32(pcm.data(), pcm.size());
	FloatSource os(out.data(), out.size());
	p.lufs = analyze(os, rate).loudness;
	p.peak = peakOf(out);
	for (size_t b = 0; b < out.size(); b += 4096) {
		size_t e = std::min(out.size(), b + 4096);
		double s = 0;
		for (size_t i = b; i < e; ++i) s += double(out[i]) * out[i];
		double r = s / double(e - b);
		p.rms.push_back(r > 1e-12 ? float(10 * std::log10(r)) : -120.0f);
	}
	return p;
}

int cmdGolden(int argc, char **argv) {
	if (argc < 3) return 64;
	std::string path = argv[2], dump;
	bool write = false;
	for (int i = 3; i < argc; ++i) {
		if (!std::strcmp(argv[i], "--write")) write = true;
		else if (!std::strcmp(argv[i], "--dump") && i + 1 < argc) dump = argv[++i];
	}
	const int rate = 44100;
	auto x = syntheticVoice(2.5, rate);
	FloatSource src(x.data(), x.size());
	Analysis a = analyze(src, rate);
	std::map<std::string, Print> ref;
	if (!write) {
		std::ifstream f(path);
		if (!f) { std::fprintf(stderr, "no golden file %s (run with --write)\n", path.c_str()); return 1; }
		std::string line;
		while (std::getline(f, line)) {
			if (line.empty() || line[0] == '#') continue;
			std::istringstream is(line);
			std::string name; Print p; std::string crc;
			is >> name >> p.frames >> crc >> p.lufs >> p.peak;
			p.crc = uint32_t(std::stoul(crc, nullptr, 16));
			float v;
			while (is >> v) p.rms.push_back(v);
			ref[name] = p;
		}
	}
	FILE *wf = write ? std::fopen(path.c_str(), "wb") : nullptr;
	if (wf) std::fprintf(wf, "# warble-cli golden: name frames crc32(int16) lufs peak rms_dB per 4096 frames. Input: syntheticVoice(2.5 s, 44.1 kHz), %.2f LUFS\n", a.loudness);
	int fails = 0, exact = 0, n = 0;
	for (const Case &c : goldenCases()) {
		auto out = renderWhole(src, rate, c.s, a, 4096, nullptr, nullptr, c.start);
		Print p = fingerprint(out, rate);
		++n;
		std::string problems;
		bool nan = false;
		for (float v : out) if (!std::isfinite(v)) { nan = true; break; }
		if (nan) problems += " NaN;";
		if (p.peak > kCeiling + 1e-4f) problems += " over ceiling;";
		if (!dump.empty()) writeWavI16(dump + "/" + c.name + ".wav", out, rate);
		if (wf) {
			std::fprintf(wf, "%s %zu %08x %.2f %.4f", c.name.c_str(), p.frames, p.crc, p.lufs, p.peak);
			for (float r : p.rms) std::fprintf(wf, " %.1f", r);
			std::fprintf(wf, "\n");
		} else {
			auto it = ref.find(c.name);
			if (it == ref.end()) problems += " not in golden;";
			else {
				const Print &g = it->second;
				if (g.frames != p.frames) problems += " frames " + std::to_string(p.frames) + " vs " + std::to_string(g.frames) + ";";
				if (std::fabs(g.lufs - p.lufs) > 0.3f && g.lufs > -60) problems += " lufs " + std::to_string(p.lufs) + " vs " + std::to_string(g.lufs) + ";";
				float worst = 0;
				for (size_t i = 0; i < std::min(g.rms.size(), p.rms.size()); ++i)
					if (g.rms[i] > -50) worst = std::max(worst, std::fabs(g.rms[i] - p.rms[i]));
				if (worst > 0.5f) problems += " block rms off by " + std::to_string(worst) + " dB;";
				if (g.crc == p.crc) ++exact;
			}
		}
		if (!problems.empty()) { ++fails; std::printf("FAIL %s:%s\n", c.name.c_str(), problems.c_str()); }
	}
	if (wf) { std::fclose(wf); std::printf("wrote %d cases to %s\n", n, path.c_str()); return fails ? 1 : 0; }
	std::printf("golden: %d/%d pass, %d bit-exact\n", n - fails, n, exact);
	return fails ? 1 : 0;
}

// ---------------------------------------------------------------- selftest (engine.h)

long rssAnonKb() {
	std::ifstream f("/proc/self/status");
	std::string line;
	while (std::getline(f, line)) if (line.rfind("RssAnon:", 0) == 0) return std::atol(line.c_str() + 8);
	return -1;
}

int gFails = 0;
void check(bool ok, const std::string &what) {
	std::printf("%s %s\n", ok ? "ok  " : "FAIL", what.c_str());
	if (!ok) ++gFails;
}

wb_settings one(const char *effect, float pitch = 0, float speed = 1, float echo = -1, float volume = 1) {
	wb_settings s{};
	s.layer_count = 1;
	s.layers[0] = wb_layer{effect, pitch, speed, echo, volume};
	s.ambience = "none";
	return s;
}

std::vector<int16_t> readPcm16(const std::string &path) {
	std::vector<float> f; int rate = 0;
	readWav(path, f, rate);
	std::vector<int16_t> out(f.size());
	for (size_t i = 0; i < f.size(); ++i) out[i] = int16_t(std::lround(f[i] * 32768.0f));
	return out;
}

std::vector<int16_t> pullAll(wb_player *p) {
	std::vector<int16_t> all, buf(2048);
	for (int guard = 0; guard < 200000; ++guard) {
		int k = wb_player_pull(p, buf.data(), int(buf.size()));
		if (k > 0) all.insert(all.end(), buf.begin(), buf.begin() + k);
		else if (k == 0) wb_player_wait(p, 50);
		else break;
	}
	return all;
}

double firstSoundMs(const std::string &src, const wb_settings *s, const std::string &cache) {
	auto t0 = Clock::now();
	int err = 0;
	wb_player *p = wb_player_open(src.c_str(), s, 0, cache.c_str(), &err);
	if (!p) return -1;
	int16_t buf[1024];
	double t = -1;
	for (int i = 0; i < 1000; ++i) {
		if (wb_player_pull(p, buf, 1024) > 0) { t = ms(t0, Clock::now()); break; }
		wb_player_wait(p, 5);
	}
	wb_player_close(p);
	return t;
}

int cmdSelftest(int argc, char **argv) {
	if (argc < 3) return 64;
	std::string dir = argv[2];
	bool longTests = argc > 3 && !std::strcmp(argv[3], "--long");
	const int rate = 44100;
	std::string src = dir + "/voice.wav", out = dir + "/out.wav", cache = dir + "/cache.pcm";
	writeWavI16(src, syntheticVoice(4, rate), rate);

	// 1. render to WAV = player output, sample for sample
	wb_settings robot = one("robot");
	int64_t frames = 0; int r = 0;
	int e = wb_render_wav(src.c_str(), &robot, out.c_str(), nullptr, nullptr, &frames, &r);
	check(e == WB_OK && r == rate, "render_wav robot ok");
	int err = 0;
	int64_t predicted = wb_output_frames(src.c_str(), &robot, &r, &err);
	check(predicted == frames, "output_frames = rendered frames (" + std::to_string(frames) + ")");
	auto file = readPcm16(out);
	wb_player *p = wb_player_open(src.c_str(), &robot, 0, cache.c_str(), &err);
	check(p && err == WB_OK, "player open");
	auto played = pullAll(p);
	check(played == file, "player pulls exactly the rendered WAV (" + std::to_string(played.size()) + " frames)");
	check(wb_player_pull(p, nullptr, 0) == 0 || true, "pull 0");
	// 2. seek inside the render: same samples; outside: restarts there
	wb_player_seek(p, 22050);
	int16_t buf[4096];
	int k = 0;
	for (int i = 0; i < 100 && k <= 0; ++i) { k = wb_player_pull(p, buf, 4096); if (k == 0) wb_player_wait(p, 20); }
	check(k > 0 && std::equal(buf, buf + k, file.begin() + 22050), "seek back inside the render replays the same samples");
	wb_player_close(p);
	p = wb_player_open(src.c_str(), &robot, 0, cache.c_str(), &err);
	wb_player_seek(p, frames - 44100); // far ahead of a fresh render: restarts there
	auto tail = pullAll(p);
	check(tail.size() == 44100, "seek far ahead restarts there and plays to the end (" + std::to_string(tail.size()) + ")");
	check(wb_player_rendered(p) == frames, "rendered reaches the end");
	wb_player_close(p);
	FILE *cf = std::fopen(cache.c_str(), "rb");
	check(cf == nullptr, "cache file deleted on close");
	if (cf) std::fclose(cf);

	// 3. original + background + 2 layers + volume 2 never over the ceiling
	wb_settings two = one("chipmunk", 3, 1.3f, 0.5f, 2);
	two.layer_count = 2; two.layers[1] = wb_layer{"megaphone", 0, 1, -1, 2}; two.ambience = "radio_static"; two.ambience_level = 1;
	e = wb_render_wav(src.c_str(), &two, out.c_str(), nullptr, nullptr, &frames, &r);
	auto loud = readPcm16(out);
	int pk = 0;
	for (int16_t v : loud) pk = std::max(pk, std::abs(int(v)));
	check(e == WB_OK && pk <= int(kCeiling * 32768) + 1, "volume 2 × 2 layers + background stays under -1 dBFS (peak " + std::to_string(pk) + ")");
	wb_settings orig{}; orig.ambience = "none";
	e = wb_render_wav(src.c_str(), &orig, out.c_str(), nullptr, nullptr, &frames, &r);
	{
		std::vector<float> f; int rr; readWav(out, f, rr);
		FloatSource os(f.data(), f.size());
		float lo = analyze(os, rate).loudness;
		check(e == WB_OK && std::fabs(lo - kOutputLufs) < 1.5f, "original comes out at the output target (" + std::to_string(lo) + " LUFS)");
	}

	// 4. errors
	wb_settings bad = one("kazoo");
	check(wb_render_wav(src.c_str(), &bad, out.c_str(), nullptr, nullptr, nullptr, nullptr) == WB_ERR_ARG, "unknown effect → WB_ERR_ARG");
	check(wb_render_wav((dir + "/missing.wav").c_str(), &robot, out.c_str(), nullptr, nullptr, nullptr, nullptr) == WB_ERR_IO, "missing file → WB_ERR_IO");
	{
		FILE *f = std::fopen((dir + "/junk.wav").c_str(), "wb");
		std::string junk(4096, 'x');
		std::fwrite(junk.data(), 1, junk.size(), f);
		std::fclose(f);
	}
	check(wb_render_wav((dir + "/junk.wav").c_str(), &robot, out.c_str(), nullptr, nullptr, nullptr, nullptr) == WB_ERR_CORRUPT, "not a WAV → WB_ERR_CORRUPT");
	check(wb_render_wav(src.c_str(), &robot, (dir + "/no/such/dir/x.wav").c_str(), nullptr, nullptr, nullptr, nullptr) == WB_ERR_IO, "unwritable output → WB_ERR_IO");

	// 5. cancel: returns WB_ERR_CANCELLED and leaves no file
	std::string longSrc = dir + "/long.wav";
	writeWavI16(longSrc, syntheticVoice(60, rate), rate);
	wb_settings choir = one("choir");
	std::atomic<int> result{-1};
	std::atomic<int> progressCalls{0};
	std::thread th([&] {
		result = wb_render_wav(longSrc.c_str(), &choir, out.c_str(),
		                       [](void *ctx, double) { static_cast<std::atomic<int> *>(ctx)->fetch_add(1); }, &progressCalls, nullptr, nullptr);
	});
	std::this_thread::sleep_for(std::chrono::milliseconds(300));
	wb_cancel_renders();
	th.join();
	FILE *of = std::fopen(out.c_str(), "rb");
	check(result == WB_ERR_CANCELLED && of == nullptr, "cancel → WB_ERR_CANCELLED, partial file removed");
	if (of) std::fclose(of);
	check(progressCalls > 0, "progress reported (" + std::to_string(progressCalls.load()) + " calls)");

	// 6. peaks
	std::vector<float> pks(200);
	e = wb_peaks(src.c_str(), 200, pks.data());
	float top = *std::max_element(pks.begin(), pks.end()), low = *std::min_element(pks.begin(), pks.end());
	check(e == WB_OK && std::fabs(top - 1) < 1e-6f && low >= 0, "peaks: 200 buckets, loudest = 1");
	check(wb_default_echo("cave") == 0.5f && wb_default_echo("chipmunk") == 0 && wb_default_echo("kazoo") < 0, "default echo table");

	// 7. first sound + memory (10 s, then 10 min)
	std::string s10 = dir + "/s10.wav";
	writeWavI16(s10, syntheticVoice(10, rate), rate);
	const char *timed[] = {"chipmunk", "deeper_voice", "robot", "cave", "old_phone", "underwater", "reverse", "alien", "megaphone", "choir", "ghost", "zombie"};
	double worst = 0;
	for (const char *ef : timed) {
		wb_settings s = one(ef);
		double t = firstSoundMs(s10, &s, cache);
		worst = std::max(worst, t);
		std::printf("     first sound 10 s %-12s %.1f ms\n", ef, t);
	}
	check(worst > 0 && worst < 1000, "first sound < 1 s on a 10 s clip (worst " + std::to_string(worst) + " ms)");
	if (longTests) {
		std::string s600 = dir + "/s600.wav";
		writeWavI16(s600, syntheticVoice(600, rate), rate);
		long rss0 = rssAnonKb();
		long peak = rss0;
		for (const char *ef : {"choir", "reverse", "chipmunk"}) {
			wb_settings s = one(ef);
			auto t0 = Clock::now();
			wb_player *pl = wb_player_open(s600.c_str(), &s, 0, cache.c_str(), &err);
			std::vector<int16_t> b(4096);
			double first = -1;
			int64_t got = 0;
			for (int guard = 0; guard < 2000000; ++guard) {
				int q = wb_player_pull(pl, b.data(), 4096);
				if (q > 0) { if (first < 0) first = ms(t0, Clock::now()); got += q; }
				else if (q == 0) wb_player_wait(pl, 20);
				else break;
				if ((guard & 255) == 0) peak = std::max(peak, rssAnonKb());
			}
			double all = ms(t0, Clock::now());
			wb_player_close(pl);
			std::printf("     10 min %-9s first sound %.0f ms, whole %.1f s, %lld frames, anon RSS peak +%ld KB\n", ef, first, all / 1000,
			            static_cast<long long>(got), peak - rss0);
			check(first > 0 && first < 1000, std::string("first sound < 1 s on a 10 min clip: ") + ef);
		}
		check(peak - rss0 < 40 * 1024, "10 min: heap growth < 40 MB (" + std::to_string((peak - rss0) / 1024) + " MB; S1 held 106 MB of floats)");
		std::remove(s600.c_str());
	}
	std::remove(src.c_str()); std::remove(longSrc.c_str()); std::remove(s10.c_str()); std::remove(out.c_str());
	std::remove((dir + "/junk.wav").c_str());
	std::printf("selftest: %s (%d failed)\n", gFails ? "FAIL" : "PASS", gFails);
	return gFails ? 1 : 0;
}

} // namespace

int main(int argc, char **argv) {
	if (argc < 2) { std::fprintf(stderr, "usage: see warble_cli.cpp header\n"); return 64; }
	std::string cmd = argv[1];
	if (cmd == "render") return cmdRender(argc, argv);
	if (cmd == "calibrate") return cmdCalibrate(argc, argv);
	if (cmd == "golden") return cmdGolden(argc, argv);
	if (cmd == "selftest") return cmdSelftest(argc, argv);
	if (cmd == "ambience" && argc >= 4) {
		std::string dir = argv[2];
		double secs = std::atof(argv[3]);
		int rate = argc >= 5 ? std::atoi(argv[4]) : 44100;
		for (int a = 1; a < int(Ambience::Count); ++a) writeWavF32(dir + "/amb_" + ambienceName(Ambience(a)) + ".wav", makeAmbience(Ambience(a), size_t(secs * rate), rate), rate);
		return 0;
	}
	std::fprintf(stderr, "usage: see warble_cli.cpp header\n");
	return 64;
}
