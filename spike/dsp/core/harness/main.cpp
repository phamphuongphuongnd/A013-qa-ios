// warble-cli — runs the DSP core on WAV files (PC via the emulator, A13 via adb shell, macOS CI).
//   warble-cli render <in.wav> <outdir|-> [--effects all|a,b,...] [--chunk N] [--quality 0|1]
//                     [--pitch s] [--speed x] [--reverb r] [--volume db] [--second effect]
//                     [--ambience name] [--amb-level l] [--loop-to-seconds S]
//                     [--block-ms B --interval-ms I] (stretch tuning) [--threads 0|1] [--half 0|1]
//     writes <outdir>/<effect>.wav (float32 mono) and prints CSV:
//     effect,in_s,out_s,first_chunk_ms,total_ms
//   warble-cli ambience <outdir> <seconds> [rate]   writes the 6 self-made background sounds
#include "../warble.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

namespace {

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
					else if (bits == 24) acc += float(int32_t(uint32_t(q[0] << 8 | q[1] << 16 | q[2] << 24)) >> 8) / 8388608.0f;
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

bool writeWav(const std::string &path, const std::vector<float> &x, int rate) {
	FILE *f = std::fopen(path.c_str(), "wb");
	if (!f) return false;
	auto w32 = [&](uint32_t v) { std::fwrite(&v, 4, 1, f); };
	auto w16 = [&](uint16_t v) { std::fwrite(&v, 2, 1, f); };
	uint32_t bytes = uint32_t(x.size() * 4);
	std::fwrite("RIFF", 1, 4, f); w32(36 + bytes); std::fwrite("WAVEfmt ", 1, 8, f);
	w32(16); w16(3); w16(1); w32(uint32_t(rate)); w32(uint32_t(rate) * 4); w16(4); w16(32);
	std::fwrite("data", 1, 4, f); w32(bytes);
	std::fwrite(x.data(), 4, x.size(), f);
	std::fclose(f);
	return true;
}

double ms(std::chrono::steady_clock::time_point a, std::chrono::steady_clock::time_point b) {
	return std::chrono::duration<double, std::milli>(b - a).count();
}

} // namespace

int main(int argc, char **argv) {
	using namespace warble;
	if (argc < 2) { std::fprintf(stderr, "usage: see main.cpp header\n"); return 64; }
	std::string cmd = argv[1];

	if (cmd == "ambience" && argc >= 4) {
		std::string dir = argv[2];
		double secs = std::atof(argv[3]);
		int rate = argc >= 5 ? std::atoi(argv[4]) : 44100;
		for (int a = 1; a < int(Ambience::Count); ++a) {
			auto t0 = std::chrono::steady_clock::now();
			auto x = makeAmbience(Ambience(a), size_t(secs * rate), rate);
			auto t1 = std::chrono::steady_clock::now();
			writeWav(dir + "/amb_" + ambienceName(Ambience(a)) + ".wav", x, rate);
			std::printf("%s,%.3f\n", ambienceName(Ambience(a)), ms(t0, t1));
		}
		return 0;
	}
	if (cmd != "render" || argc < 4) { std::fprintf(stderr, "usage: see main.cpp header\n"); return 64; }

	std::string in = argv[2], dir = argv[3], effects = "all";
	size_t chunk = 22050;
	double loopTo = 0;
	Controls c;
	for (int i = 4; i + 1 < argc; i += 2) {
		std::string k = argv[i], v = argv[i + 1];
		if (k == "--effects") effects = v;
		else if (k == "--chunk") chunk = size_t(std::atol(v.c_str()));
		else if (k == "--quality") c.quality = std::atoi(v.c_str());
		else if (k == "--pitch") c.pitchSemis = float(std::atof(v.c_str()));
		else if (k == "--speed") c.speed = float(std::atof(v.c_str()));
		else if (k == "--reverb") c.reverb = float(std::atof(v.c_str()));
		else if (k == "--volume") c.volumeDb = float(std::atof(v.c_str()));
		else if (k == "--second") c.second = effectFromName(v.c_str());
		else if (k == "--ambience") c.ambience = ambienceFromName(v.c_str());
		else if (k == "--amb-level") c.ambienceLevel = float(std::atof(v.c_str()));
		else if (k == "--loop-to-seconds") loopTo = std::atof(v.c_str());
		else if (k == "--block-ms") c.stretchBlockMs = float(std::atof(v.c_str()));
		else if (k == "--interval-ms") c.stretchIntervalMs = float(std::atof(v.c_str()));
		else if (k == "--threads") c.threads = std::atoi(v.c_str()) != 0;
		else if (k == "--half") c.halfRateStretch = std::atoi(v.c_str()) != 0;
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

	std::vector<Effect> list;
	if (effects == "all") for (int e = 0; e < kEffectCount; ++e) list.push_back(Effect(e));
	else {
		size_t s = 0;
		while (s <= effects.size()) {
			size_t e = effects.find(',', s);
			if (e == std::string::npos) e = effects.size();
			Effect ef = effectFromName(effects.substr(s, e - s).c_str());
			if (ef == Effect::Count) { std::fprintf(stderr, "unknown effect %s\n", effects.substr(s, e - s).c_str()); return 64; }
			list.push_back(ef);
			s = e + 1;
		}
	}

	std::printf("effect,in_s,out_s,first_chunk_ms,total_ms\n");
	for (Effect e : list) {
		auto t0 = std::chrono::steady_clock::now();
		Renderer r(x.data(), x.size(), rate, e, c);
		std::vector<float> out(r.totalFrames());
		size_t at = r.render(out.data(), std::min(chunk, out.size()));
		auto t1 = std::chrono::steady_clock::now();
		while (size_t got = r.render(out.data() + at, std::min(chunk, out.size() - at))) at += got;
		auto t2 = std::chrono::steady_clock::now();
		std::printf("%s,%.3f,%.3f,%.2f,%.2f\n", effectName(e), double(x.size()) / rate, double(out.size()) / rate, ms(t0, t1), ms(t0, t2));
		std::fflush(stdout);
		if (dir != "-") writeWav(dir + "/" + effectName(e) + ".wav", out, rate);
	}
	return 0;
}
