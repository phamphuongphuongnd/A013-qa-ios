// Warblebox DSP engine. See engine.h.
#include "engine.h"

#include "warble.h"

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

namespace {

using Clock = std::chrono::steady_clock;

// ---------------------------------------------------------------- WAV in (mmap)

struct WavFile {
	int fd = -1;
	void *map = nullptr;
	size_t mapLen = 0;
	std::vector<int16_t> copy; // only when the data chunk is not 2-byte aligned
	const int16_t *data = nullptr;
	size_t frames = 0;
	int channels = 1, rate = 44100;
	std::unique_ptr<warble::Int16Source> source;
	~WavFile() {
		if (map) munmap(map, mapLen);
		if (fd >= 0) close(fd);
	}
};

uint32_t le16(const unsigned char *p) { return uint32_t(p[0]) | uint32_t(p[1]) << 8; }
uint32_t le32(const unsigned char *p) { return le16(p) | le16(p + 2) << 16; }

std::shared_ptr<WavFile> openWav(const char *path, int &err) {
	auto w = std::make_shared<WavFile>();
	err = WB_OK;
	w->fd = open(path, O_RDONLY);
	if (w->fd < 0) { err = WB_ERR_IO; return nullptr; }
	struct stat st {};
	if (fstat(w->fd, &st) != 0 || st.st_size < 44) { err = st.st_size < 44 ? WB_ERR_CORRUPT : WB_ERR_IO; return nullptr; }
	w->mapLen = size_t(st.st_size);
	w->map = mmap(nullptr, w->mapLen, PROT_READ, MAP_SHARED, w->fd, 0);
	if (w->map == MAP_FAILED) { w->map = nullptr; err = WB_ERR_IO; return nullptr; }
	const unsigned char *d = static_cast<const unsigned char *>(w->map);
	const size_t len = w->mapLen;
	if (std::memcmp(d, "RIFF", 4) != 0 || std::memcmp(d + 8, "WAVE", 4) != 0) { err = WB_ERR_CORRUPT; return nullptr; }
	int fmt = 0, bits = 0;
	bool haveFmt = false;
	size_t p = 12;
	while (p + 8 <= len) {
		size_t clen = le32(d + p + 4);
		if (std::memcmp(d + p, "fmt ", 4) == 0 && p + 8 + 16 <= len) {
			fmt = int(le16(d + p + 8));
			w->channels = int(le16(d + p + 10));
			w->rate = int(le32(d + p + 12));
			bits = int(le16(d + p + 22));
			if (fmt == 0xFFFE && clen >= 26 && p + 8 + 26 <= len) fmt = int(le16(d + p + 32));
			haveFmt = true;
		} else if (std::memcmp(d + p, "data", 4) == 0) {
			if (!haveFmt || fmt != 1 || bits != 16 || w->channels < 1 || w->channels > 8 || w->rate < 8000 || w->rate > 192000) {
				err = WB_ERR_CORRUPT;
				return nullptr;
			}
			size_t start = p + 8;
			size_t bytes = len - start; // a size of 0 / 0xFFFFFFFF (file still being written, crash-saved) = the rest of the file
			if (clen > 0 && clen != 0xFFFFFFFFu && clen <= bytes) bytes = clen;
			w->frames = bytes / (2 * size_t(w->channels));
			if (start % 2 == 0) {
				w->data = reinterpret_cast<const int16_t *>(d + start);
			} else {
				w->copy.resize(w->frames * size_t(w->channels));
				std::memcpy(w->copy.data(), d + start, w->copy.size() * 2);
				w->data = w->copy.data();
			}
			w->source.reset(new warble::Int16Source(w->data, w->frames, w->channels));
			return w;
		}
		p += 8 + clen + (clen & 1);
	}
	err = WB_ERR_CORRUPT;
	return nullptr;
}

// Loudness of a source file, remembered per (path, size, mtime): Studio previews the same clip many times.
warble::Analysis analysisFor(const char *path, const WavFile &w) {
	static std::mutex mu;
	static std::map<std::string, std::pair<std::string, warble::Analysis>> cache;
	struct stat st {};
	std::string key = path, stamp;
	if (stat(path, &st) == 0) stamp = std::to_string(static_cast<long long>(st.st_size)) + ":" + std::to_string(static_cast<long long>(st.st_mtime));
	{
		std::lock_guard<std::mutex> g(mu);
		auto it = cache.find(key);
		if (it != cache.end() && it->second.first == stamp) return it->second.second;
	}
	warble::Analysis a = warble::analyze(*w.source, w.rate);
	std::lock_guard<std::mutex> g(mu);
	if (cache.size() > 32) cache.clear();
	cache[key] = {stamp, a};
	return a;
}

bool toSettings(const wb_settings *in, warble::Settings &s) {
	s = warble::Settings{};
	if (!in) return true;
	s.layerCount = std::min(std::max(in->layer_count, 0), 2);
	for (int i = 0; i < s.layerCount; ++i) {
		const wb_layer &l = in->layers[i];
		warble::Effect e = warble::effectFromName(l.effect);
		if (e == warble::Effect::Count) return false;
		s.layers[i].effect = e;
		s.layers[i].pitch = l.pitch;
		s.layers[i].speed = l.speed;
		s.layers[i].echo = l.echo;
		s.layers[i].volume = l.volume;
	}
	if (in->ambience && in->ambience[0]) {
		warble::Ambience a = warble::ambienceFromName(in->ambience);
		if (a == warble::Ambience::Count) return false;
		s.ambience = a;
	}
	s.ambienceLevel = std::min(std::max(in->ambience_level, 0.0f), 1.0f);
	return true;
}

inline int16_t toI16(float x) {
	float v = std::round(x * 32767.0f);
	return int16_t(std::min(32767.0f, std::max(-32768.0f, v)));
}

std::atomic<int> gCancelGen{0};

} // namespace

// ---------------------------------------------------------------- player

namespace {
struct Segment {
	std::thread th;
	std::atomic<bool> stop{false};
	std::atomic<int64_t> rendered{0}; // frames written, relative to start
	std::atomic<int> error{WB_OK};
	std::atomic<bool> done{false};
	int64_t start = 0, total = 0;
};
} // namespace

struct wb_player {
	std::shared_ptr<WavFile> wav;
	warble::Settings settings;
	warble::Analysis analysis;
	int64_t full = 0;
	std::string cachePath;
	int fd = -1;
	std::unique_ptr<Segment> seg;
	std::atomic<int64_t> pos{0};
	std::mutex mu;            // seg (+ pos writes)
	std::mutex waitMu;
	std::condition_variable cv;
	Clock::time_point opened;
	std::atomic<double> firstChunkMs{-1};

	void startSegment(int64_t from) { // mu held (or not yet shared)
		stopSegment();
		auto s = std::make_unique<Segment>();
		s->start = from;
		s->total = full - from;
		Segment *sp = s.get();
		seg = std::move(s);
		sp->th = std::thread([this, sp] { run(sp); });
	}
	void stopSegment() {
		if (!seg) return;
		seg->stop = true;
		if (seg->th.joinable()) seg->th.join();
		seg.reset();
	}
	void run(Segment *s) {
		try {
			warble::Renderer r(*wav->source, wav->rate, settings, analysis, size_t(s->start));
			std::vector<float> f(16384);
			std::vector<int16_t> pcm(16384);
			size_t chunk = 4096; // small first chunk: sound starts sooner
			while (!s->stop) {
				size_t got = r.render(f.data(), chunk);
				if (got == 0) break;
				for (size_t i = 0; i < got; ++i) pcm[i] = toI16(f[i]);
				off_t at = off_t(s->rendered.load()) * 2;
				size_t want = got * 2, wrote = 0;
				while (wrote < want) {
					ssize_t k = pwrite(fd, reinterpret_cast<const char *>(pcm.data()) + wrote, want - wrote, at + off_t(wrote));
					if (k <= 0) {
						if (k < 0 && errno == EINTR) continue;
						s->error = (errno == ENOSPC || k == 0) ? WB_ERR_NO_SPACE : WB_ERR_IO;
						break;
					}
					wrote += size_t(k);
				}
				if (s->error != WB_OK) break;
				s->rendered += int64_t(got);
				if (firstChunkMs.load() < 0)
					firstChunkMs = std::chrono::duration<double, std::milli>(Clock::now() - opened).count();
				cv.notify_all();
				chunk = f.size();
			}
		} catch (...) {
			s->error = WB_ERR_IO;
		}
		s->done = true;
		cv.notify_all();
	}
};

extern "C" {

int64_t wb_output_frames(const char *src, const wb_settings *settings, int *rate, int *err) {
	int e = WB_OK;
	auto w = openWav(src, e);
	if (!w) { if (err) *err = e; return -1; }
	warble::Settings s;
	if (!toSettings(settings, s)) { if (err) *err = WB_ERR_ARG; return -1; }
	if (rate) *rate = w->rate;
	if (err) *err = WB_OK;
	return int64_t(warble::Renderer::outputFrames(w->frames, w->rate, s));
}

wb_player *wb_player_open(const char *src, const wb_settings *settings, int64_t start_frame, const char *cache_file, int *err) {
	auto t0 = Clock::now();
	int e = WB_OK;
	auto w = openWav(src, e);
	if (!w) { if (err) *err = e; return nullptr; }
	auto p = std::make_unique<wb_player>();
	p->opened = t0;
	if (!toSettings(settings, p->settings)) { if (err) *err = WB_ERR_ARG; return nullptr; }
	p->wav = w;
	p->analysis = analysisFor(src, *w);
	p->full = int64_t(warble::Renderer::outputFrames(w->frames, w->rate, p->settings));
	p->cachePath = cache_file;
	p->fd = open(cache_file, O_RDWR | O_CREAT | O_TRUNC, 0600);
	if (p->fd < 0) { if (err) *err = errno == ENOSPC ? WB_ERR_NO_SPACE : WB_ERR_IO; return nullptr; }
	int64_t from = std::min(std::max<int64_t>(start_frame, 0), p->full);
	p->pos = from;
	p->startSegment(from);
	if (err) *err = WB_OK;
	return p.release();
}

int wb_player_rate(const wb_player *p) { return p->wav->rate; }
int64_t wb_player_total(const wb_player *p) { return p->full; }
int64_t wb_player_position(const wb_player *p) { return p->pos.load(); }

int64_t wb_player_rendered(const wb_player *p) {
	auto *q = const_cast<wb_player *>(p);
	std::lock_guard<std::mutex> g(q->mu);
	return q->seg ? q->seg->start + q->seg->rendered.load() : q->pos.load();
}

int wb_player_error(const wb_player *p) {
	auto *q = const_cast<wb_player *>(p);
	std::lock_guard<std::mutex> g(q->mu);
	return q->seg ? q->seg->error.load() : WB_OK;
}

int wb_player_pull(wb_player *p, int16_t *dst, int n) {
	std::unique_lock<std::mutex> g(p->mu, std::try_to_lock);
	if (!g.owns_lock() || !p->seg || n <= 0) return 0; // a seek is swapping segments
	Segment &s = *p->seg;
	if (p->pos >= p->full) return -1;
	int64_t rel = p->pos.load() - s.start;
	int64_t avail = s.rendered.load() - rel;
	if (avail <= 0) {
		if (s.error != WB_OK) return -2;
		if (s.done) return -1;
		return 0;
	}
	int k = int(std::min<int64_t>(avail, n));
	ssize_t got = pread(p->fd, dst, size_t(k) * 2, off_t(rel) * 2);
	if (got <= 0) return 0;
	k = int(got / 2);
	p->pos += k;
	return k;
}

void wb_player_wait(wb_player *p, int timeout_ms) {
	std::unique_lock<std::mutex> g(p->waitMu);
	p->cv.wait_for(g, std::chrono::milliseconds(timeout_ms));
}

void wb_player_seek(wb_player *p, int64_t frame) {
	std::lock_guard<std::mutex> g(p->mu);
	frame = std::min(std::max<int64_t>(frame, 0), p->full);
	int64_t have0 = p->seg ? p->seg->start : 0;
	int64_t have1 = p->seg ? p->seg->start + p->seg->rendered.load() : 0;
	int64_t soon = int64_t(p->wav->rate) * 2; // a little ahead of the render: just wait for it
	bool failed = p->seg && p->seg->error != WB_OK;
	if (p->seg && !failed && frame >= have0 && frame <= have1 + soon) {
		p->pos = frame;
		return;
	}
	p->pos = frame;
	p->startSegment(frame);
}

double wb_player_first_chunk_ms(const wb_player *p) { return p->firstChunkMs.load(); }

void wb_player_close(wb_player *p) {
	if (!p) return;
	{
		std::lock_guard<std::mutex> g(p->mu);
		p->stopSegment();
	}
	if (p->fd >= 0) close(p->fd);
	unlink(p->cachePath.c_str());
	delete p;
}

// ---------------------------------------------------------------- render to WAV

int wb_render_wav(const char *src, const wb_settings *settings, const char *out, wb_progress_fn progress, void *ctx,
                  int64_t *out_frames, int *out_rate) {
	const int gen = gCancelGen.load();
	int e = WB_OK;
	auto w = openWav(src, e);
	if (!w) return e;
	warble::Settings s;
	if (!toSettings(settings, s)) return WB_ERR_ARG;
	warble::Analysis a = analysisFor(src, *w);
	FILE *f = std::fopen(out, "wb");
	if (!f) return errno == ENOSPC ? WB_ERR_NO_SPACE : WB_ERR_IO;
	int result = WB_OK;
	int64_t frames = 0;
	try {
		warble::Renderer r(*w->source, w->rate, s, a);
		const int64_t total = int64_t(r.totalFrames());
		unsigned char hdr[44] = {};
		std::fwrite(hdr, 1, 44, f); // patched at the end
		std::vector<float> buf(16384);
		std::vector<int16_t> pcm(16384);
		int lastPct = -1;
		while (true) {
			if (gCancelGen.load() != gen) { result = WB_ERR_CANCELLED; break; }
			size_t got = r.render(buf.data(), buf.size());
			if (got == 0) break;
			for (size_t i = 0; i < got; ++i) pcm[i] = toI16(buf[i]);
			if (std::fwrite(pcm.data(), 2, got, f) != got) { result = errno == ENOSPC ? WB_ERR_NO_SPACE : WB_ERR_IO; break; }
			frames += int64_t(got);
			int pct = total > 0 ? int(frames * 100 / total) : 100;
			if (progress && pct != lastPct) { lastPct = pct; progress(ctx, double(frames) / double(std::max<int64_t>(total, 1))); }
		}
		if (result == WB_OK) {
			uint32_t bytes = uint32_t(frames * 2), rate = uint32_t(w->rate);
			auto put16 = [&](int at, uint32_t v) { hdr[at] = uint8_t(v); hdr[at + 1] = uint8_t(v >> 8); };
			auto put32 = [&](int at, uint32_t v) { put16(at, v & 0xFFFF); put16(at + 2, v >> 16); };
			std::memcpy(hdr, "RIFF", 4); put32(4, 36 + bytes); std::memcpy(hdr + 8, "WAVEfmt ", 8);
			put32(16, 16); put16(20, 1); put16(22, 1); put32(24, rate); put32(28, rate * 2); put16(32, 2); put16(34, 16);
			std::memcpy(hdr + 36, "data", 4); put32(40, bytes);
			if (std::fseek(f, 0, SEEK_SET) != 0 || std::fwrite(hdr, 1, 44, f) != 44) result = WB_ERR_IO;
		}
	} catch (...) {
		result = WB_ERR_IO;
	}
	if (std::fflush(f) != 0 && result == WB_OK) result = errno == ENOSPC ? WB_ERR_NO_SPACE : WB_ERR_IO;
	if (std::fclose(f) != 0 && result == WB_OK) result = errno == ENOSPC ? WB_ERR_NO_SPACE : WB_ERR_IO;
	if (result != WB_OK) { std::remove(out); return result; }
	if (out_frames) *out_frames = frames;
	if (out_rate) *out_rate = w->rate;
	return WB_OK;
}

void wb_cancel_renders(void) { gCancelGen.fetch_add(1); }

// ---------------------------------------------------------------- peaks

int wb_peaks(const char *src, int buckets, float *out) {
	if (buckets <= 0) return WB_OK;
	int e = WB_OK;
	auto w = openWav(src, e);
	if (!w) return e;
	const size_t n = w->frames, ch = size_t(w->channels);
	float top = 0;
	for (int b = 0; b < buckets; ++b) {
		size_t s0 = n * size_t(b) / size_t(buckets), s1 = n * size_t(b + 1) / size_t(buckets);
		int m = 0;
		for (size_t i = s0 * ch; i < s1 * ch; ++i) { int v = w->data[i]; m = std::max(m, v < 0 ? -v : v); }
		out[b] = float(m) / 32768.0f;
		top = std::max(top, out[b]);
	}
	if (top > 1e-4f) for (int b = 0; b < buckets; ++b) out[b] /= top;
	return WB_OK;
}

float wb_default_echo(const char *effect) {
	warble::Effect e = warble::effectFromName(effect);
	return e == warble::Effect::Count ? -1.0f : warble::defaultEcho(e);
}

} // extern "C"
