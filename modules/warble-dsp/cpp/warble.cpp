// Warblebox DSP core. See warble.h.
#include "warble.h"

#include "signalsmith-stretch/signalsmith-stretch.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <functional>
#include <thread>

namespace warble {

void FloatSource::read(size_t at, size_t n, float *dst) const { std::memcpy(dst, p_ + at, n * sizeof(float)); }

void Int16Source::read(size_t at, size_t n, float *dst) const {
	const float k = 1.0f / 32768.0f;
	if (ch_ == 1) {
		const int16_t *s = p_ + at;
		for (size_t i = 0; i < n; ++i) dst[i] = float(s[i]) * k;
		return;
	}
	const int16_t *s = p_ + at * size_t(ch_);
	const float kc = k / float(ch_);
	for (size_t i = 0; i < n; ++i) {
		int acc = 0;
		for (int c = 0; c < ch_; ++c) acc += s[c];
		dst[i] = float(acc) * kc;
		s += ch_;
	}
}

namespace {

constexpr float kPi = 3.14159265358979f;
constexpr float kTwoPi = 2 * kPi;

float clampf(float v, float lo, float hi) { return std::min(std::max(v, lo), hi); }

// ---------------------------------------------------------------- small building blocks

struct Rng { // xorshift32: same numbers on every platform
	uint32_t s;
	explicit Rng(uint32_t seed = 1) : s(seed ? seed : 1) {}
	uint32_t next() { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return s; }
	float uni() { return float(next() >> 8) * (1.0f / 16777216.0f); } // [0,1)
	float bi() { return uni() * 2 - 1; }                             // [-1,1)
};

struct Biquad { // RBJ cookbook, transposed direct form II
	float b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1 = 0, z2 = 0;
	static float clampF(float sr, float f) { return std::min(std::max(f, 10.0f), sr * 0.45f); }
	void set(float nb0, float nb1, float nb2, float a0, float na1, float na2) {
		b0 = nb0 / a0; b1 = nb1 / a0; b2 = nb2 / a0; a1 = na1 / a0; a2 = na2 / a0;
	}
	void lowpass(float sr, float f, float q = 0.7071f) {
		float w = kTwoPi * clampF(sr, f) / sr, c = std::cos(w), al = std::sin(w) / (2 * q);
		set((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al);
	}
	void highpass(float sr, float f, float q = 0.7071f) {
		float w = kTwoPi * clampF(sr, f) / sr, c = std::cos(w), al = std::sin(w) / (2 * q);
		set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al);
	}
	void peak(float sr, float f, float q, float db) {
		float A = std::pow(10.0f, db / 40), w = kTwoPi * clampF(sr, f) / sr, c = std::cos(w), al = std::sin(w) / (2 * q);
		set(1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A);
	}
	void highshelf(float sr, float f, float q, float db) {
		float A = std::pow(10.0f, db / 40), w = kTwoPi * clampF(sr, f) / sr, c = std::cos(w), al = std::sin(w) / (2 * q);
		float sq = 2 * std::sqrt(A) * al;
		set(A * ((A + 1) + (A - 1) * c + sq), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - sq),
		    (A + 1) - (A - 1) * c + sq, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - sq);
	}
	float operator()(float x) {
		float y = b0 * x + z1;
		z1 = b1 * x - a1 * y + z2;
		z2 = b2 * x - a2 * y;
		return y;
	}
};

struct Delay { // power-of-two circular buffer with linear-interpolated taps; tap(1) = newest sample
	std::vector<float> buf;
	size_t w = 0, mask = 0;
	void init(size_t maxDelay) {
		size_t n = 8;
		while (n < maxDelay + 4) n <<= 1;
		buf.assign(n, 0.0f); mask = n - 1; w = 0;
	}
	void push(float x) { buf[w] = x; w = (w + 1) & mask; }
	float tap(float d) const {
		size_t di = size_t(d);
		float fr = d - float(di);
		return buf[(w - di) & mask] * (1 - fr) + buf[(w - di - 1) & mask] * fr;
	}
	float tapInt(size_t d) const { return buf[(w - d) & mask]; }
};

struct Osc { // complex rotation (no sin() per sample); resynced from the exact phase every 1024 steps
	double phase = 0, inc = 0;
	float c = 1, s = 0, dc = 1, ds = 0;
	int k = 0;
	void sync() { c = float(std::cos(2 * 3.14159265358979 * phase)); s = float(std::sin(2 * 3.14159265358979 * phase)); }
	void set(float sr, float hz, float startPhase = 0) {
		inc = double(hz) / sr; phase = startPhase; k = 0;
		dc = float(std::cos(2 * 3.14159265358979 * inc)); ds = float(std::sin(2 * 3.14159265358979 * inc));
		sync();
	}
	float sin() {
		float v = s;
		float nc = c * dc - s * ds, ns = s * dc + c * ds;
		c = nc; s = ns;
		phase += inc; if (phase >= 1) phase -= 1;
		if (++k == 1024) { k = 0; sync(); }
		return v;
	}
};

// Freeverb-style reverb (own code: 8 damped feedback combs + 4 allpasses, Jezar's public tunings).
struct Reverb {
	struct Comb { std::vector<float> b; size_t i = 0; float store = 0; };
	struct All { std::vector<float> b; size_t i = 0; };
	Comb combs[8];
	All alls[4];
	Delay pre;
	size_t preD = 1;
	float fb = 0.84f, damp = 0.2f, wet = 0;
	void init(float sr, float room, float size, float dampIn, float wetIn, float predelayMs) {
		static const int ct[8] = {1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617};
		static const int at[4] = {556, 441, 341, 225};
		float sc = sr / 44100.0f * std::max(size, 0.2f);
		for (int k = 0; k < 8; ++k) combs[k].b.assign(std::max<size_t>(8, size_t(ct[k] * sc)), 0.0f);
		for (int k = 0; k < 4; ++k) alls[k].b.assign(std::max<size_t>(8, size_t(at[k] * sr / 44100.0f)), 0.0f);
		fb = 0.7f + 0.28f * std::min(std::max(room, 0.0f), 1.0f);
		damp = dampIn;
		wet = wetIn;
		preD = std::max<size_t>(1, size_t(predelayMs * 0.001f * sr));
		pre.init(preD + 2);
	}
	float operator()(float x) {
		pre.push(x);
		float in = pre.tapInt(preD) * 0.015f, out = 0;
		for (auto &c : combs) {
			float y = c.b[c.i];
			c.store = y * (1 - damp) + c.store * damp;
			c.b[c.i] = in + c.store * fb;
			if (++c.i == c.b.size()) c.i = 0;
			out += y;
		}
		for (auto &a : alls) {
			float bo = a.b[a.i];
			float y = -out + bo;
			a.b[a.i] = out + bo * 0.5f;
			if (++a.i == a.b.size()) a.i = 0;
			out = y;
		}
		return out;
	}
};

// Look-ahead peak limiter: never lets |y| past the ceiling, gain changes ramp over `L` samples instead of jumping.
// Gain at output time t = average over L of (min over L+1 of the gain each input sample needs) — every term of the average
// covers t, so the average is ≤ the gain t needs. Release 80 ms. Delays the signal by L samples.
struct Limiter {
	size_t L = 1, n = 0, di = 0, bi = 0, head = 0, count = 0, cap = 3;
	float ceiling = kCeiling, rel = 0.999f, g = 1;
	double boxSum = 1;
	std::vector<float> delay, box, dqv;
	std::vector<size_t> dqi;
	void init(float sr, float ceil) {
		ceiling = ceil;
		L = std::max<size_t>(1, size_t(0.003f * sr));
		delay.assign(L, 0.0f); box.assign(L, 1.0f); boxSum = double(L);
		cap = L + 2; dqv.assign(cap, 1.0f); dqi.assign(cap, 0);
		head = count = n = di = bi = 0; g = 1;
		rel = std::exp(-1.0f / (0.08f * sr));
	}
	float operator()(float x) {
		float ax = std::fabs(x), r = ax > ceiling ? ceiling / ax : 1.0f;
		while (count > 0 && dqv[(head + count - 1) % cap] >= r) --count; // monotonic deque: sliding minimum
		dqv[(head + count) % cap] = r; dqi[(head + count) % cap] = n; ++count;
		while (dqi[head] + L < n) { head = (head + 1) % cap; --count; }
		float m = dqv[head];
		boxSum += double(m) - double(box[bi]); box[bi] = m; bi = (bi + 1 == L) ? 0 : bi + 1;
		float a = float(boxSum / double(L));
		g = a < g ? a : a + (g - a) * rel;
		float y = delay[di]; delay[di] = x; di = (di + 1 == L) ? 0 : di + 1;
		++n;
		return clampf(y * g, -ceiling, ceiling);
	}
};

// ---------------------------------------------------------------- effect recipes

struct ExtraVoice { float semis; float gain; };

struct Recipe {
	// stretch stage
	float semis = 0, formantSemis = 0;
	bool formantComp = false; // true: keep the voice's formants (natural "higher/deeper voice")
	float speed = 1;
	bool reverse = false;
	ExtraVoice extra[2] = {{0, 0}, {0, 0}}; // extra pitch-shifted copies (choir); gain 0 = off
	// sound chain, in this order
	float ringHz = 0, ringMix = 0;
	float combMs = 0, combFb = 0;
	float drive = 0;                 // 0..1
	int crushBits = 0; float crushHz = 0;
	float hpHz = 0, lpHz = 0; int filterStages = 1;
	float peakHz = 0, peakDb = 0, peakQ = 1;
	float tremHz = 0, tremDepth = 0;
	float vibHz = 0, vibMs = 0;
	int chorusVoices = 0; float chorusMs = 0, chorusRate = 0, chorusMix = 0;
	float echoMs = 0, echoFb = 0, echoMix = 0, echoLp = 3000;
	float room = 0, size = 1, damp = 0.4f, wet = 0, predelayMs = 10;
	float hiss = 0, crackle = 0;
	float squelch = 0;               // radio "khục": noise burst when speech starts / ends (Walkie-talkie)
	float breath = 0;                // breathy air: high-passed noise riding the voice's envelope (Kid)
	float gainDb = 0;
};

// REPORT-dsp "Đề xuất thông số", with the three wider margins of "Việc còn lại" 4 (N1): Canyon echo mix 0.35 → 0.3,
// 8-bit 5 → 6 bit, Underwater low-pass 500 → 600 Hz (WER re-measured, modules/warble-dsp/RESULTS.md).
Recipe recipeFor(Effect e) {
	Recipe r;
	switch (e) {
	// Chipmunk ≠ Kid (the owner 29/12, real Vietnamese voice: "chi ≈ ki"): Chipmunk = very high + fast, formants follow;
	// Kid = moderately high at normal speed, child formants, thin low end, presence + breath.
	case Effect::Chipmunk: r.semis = 9; r.formantSemis = 5; r.formantComp = true; r.speed = 1.2f; r.hpHz = 200; r.gainDb = -1; break;
	case Effect::Giant: r.semis = -6; r.speed = 0.88f; r.peakHz = 120; r.peakDb = 4; r.room = 0.5f; r.size = 1.3f; r.wet = 0.12f; break;
	case Effect::Monster:
		r.semis = -10; r.formantSemis = -3; r.formantComp = true; r.drive = 0.5f; r.lpHz = 3500;
		r.tremHz = 35; r.tremDepth = 0.25f; r.room = 0.3f; r.wet = 0.1f; break;
	case Effect::Kid:
		r.semis = 6; r.formantSemis = 3; r.formantComp = true; r.hpHz = 250; r.peakHz = 3500; r.peakDb = 3; r.peakQ = 0.8f;
		r.breath = 0.15f; break;
	case Effect::HigherVoice: r.semis = 4; r.formantSemis = 2; r.formantComp = true; break;
	case Effect::DeeperVoice: r.semis = -4; r.formantSemis = -1; r.formantComp = true; r.peakHz = 150; r.peakDb = 2; break;
	case Effect::Zombie:
		r.semis = -4; r.formantSemis = -3; r.formantComp = true; r.speed = 0.9f; r.drive = 0.6f;
		r.tremHz = 18; r.tremDepth = 0.35f; r.lpHz = 2500; r.room = 0.4f; r.wet = 0.2f; break;
	case Effect::Robot: r.ringHz = 55; r.ringMix = 0.75f; r.combMs = 7; r.combFb = 0.55f; r.hpHz = 200; r.drive = 0.2f; r.gainDb = 1; break;
	case Effect::Alien:
		r.semis = 3; r.formantSemis = -4; r.formantComp = true; r.ringHz = 420; r.ringMix = 0.3f;
		r.vibHz = 7; r.vibMs = 1.2f; r.room = 0.3f; r.wet = 0.15f; break;
	case Effect::Cyborg:
		r.semis = -2; r.combMs = 4; r.combFb = 0.6f; r.ringHz = 180; r.ringMix = 0.3f; r.crushBits = 10; r.crushHz = 16000;
		r.chorusVoices = 2; r.chorusMs = 2; r.chorusRate = 0.4f; r.chorusMix = 0.4f; r.hpHz = 150; r.room = 0.25f; r.wet = 0.12f; break;
	case Effect::Bit8: r.semis = 2; r.crushBits = 6; r.crushHz = 6000; r.hpHz = 120; r.drive = 0.2f; r.gainDb = -2; break;
	case Effect::Cave:
		r.echoMs = 320; r.echoFb = 0.4f; r.echoMix = 0.3f; r.echoLp = 2500;
		r.room = 0.85f; r.size = 1.6f; r.damp = 0.7f; r.wet = 0.35f; r.lpHz = 2800; break;
	case Effect::Cathedral: r.room = 0.95f; r.size = 2.0f; r.damp = 0.15f; r.wet = 0.3f; r.predelayMs = 40; r.hpHz = 150; r.peakHz = 3000; r.peakDb = 3; break;
	case Effect::Stadium:
		r.room = 0.9f; r.size = 2.2f; r.damp = 0.5f; r.wet = 0.35f; r.echoMs = 450; r.echoFb = 0.3f; r.echoMix = 0.25f;
		r.hpHz = 120; r.peakHz = 2500; r.peakDb = 3; break;
	case Effect::Bathroom: r.room = 0.6f; r.size = 0.45f; r.damp = 0.1f; r.wet = 0.45f; r.peakHz = 800; r.peakDb = 3; r.predelayMs = 2; break;
	case Effect::CanyonEcho: r.echoMs = 600; r.echoFb = 0.4f; r.echoMix = 0.3f; r.echoLp = 3000; r.room = 0.5f; r.wet = 0.15f; break;
	case Effect::OldPhone:
		r.hpHz = 400; r.lpHz = 3200; r.filterStages = 2; r.drive = 0.4f; r.crushBits = 12; r.crushHz = 8000; r.hiss = 0.01f; r.gainDb = 2; break;
	case Effect::WalkieTalkie:
		// narrower + harsher than Old phone, and the squelch "khục" at both ends of a phrase (product.md §9.6)
		r.hpHz = 600; r.lpHz = 2600; r.filterStages = 2; r.drive = 0.75f; r.crushBits = 7; r.crushHz = 11025; r.hiss = 0.025f;
		r.squelch = 0.35f; r.gainDb = 1; break;
	case Effect::Megaphone:
		r.hpHz = 600; r.lpHz = 4000; r.filterStages = 2; r.peakHz = 1800; r.peakDb = 6; r.drive = 0.85f;
		r.room = 0.2f; r.size = 0.5f; r.wet = 0.12f; break;
	case Effect::Gramophone:
		r.hpHz = 300; r.lpHz = 4500; r.peakHz = 1200; r.peakDb = 4; r.vibHz = 0.6f; r.vibMs = 1.5f; r.crackle = 0.25f;
		r.hiss = 0.006f; r.drive = 0.2f; break;
	case Effect::Underwater:
		r.lpHz = 600; r.filterStages = 2; r.vibHz = 2.2f; r.vibMs = 2.5f;
		r.chorusVoices = 3; r.chorusMs = 4; r.chorusRate = 0.7f; r.chorusMix = 0.5f; r.room = 0.4f; r.damp = 0.8f; r.wet = 0.3f; r.gainDb = 4; break;
	case Effect::Reverse: r.reverse = true; r.room = 0.3f; r.wet = 0.15f; break;
	case Effect::Ghost:
		r.semis = 2; r.formantSemis = 2; r.formantComp = true; r.speed = 0.92f; r.hpHz = 250; r.vibHz = 1.2f; r.vibMs = 3;
		r.tremHz = 4; r.tremDepth = 0.3f; r.echoMs = 280; r.echoFb = 0.4f; r.echoMix = 0.3f;
		r.room = 0.9f; r.size = 1.5f; r.wet = 0.3f; break;
	case Effect::Choir:
		r.extra[0] = {-12, 0.45f}; r.formantComp = true; // octave below keeps formants (bass part, not a monster)
		r.chorusVoices = 4; r.chorusMs = 6; r.chorusRate = 0.5f; r.chorusMix = 0.5f;
		r.room = 0.85f; r.size = 1.4f; r.wet = 0.3f; r.predelayMs = 25; break;
	case Effect::Wobble: r.vibHz = 6; r.vibMs = 3; r.tremHz = 6; r.tremDepth = 0.3f; break;
	default: break;
	}
	return r;
}

// Echo slider: e / defaultEcho scales the voice's own reverb + echo (0 = dry); a voice without any adds a hall at 0.7·e.
void applyEcho(Recipe &r, Effect e, float echo) {
	float d = defaultEcho(e);
	if (echo < 0 || std::fabs(echo - d) < 1e-4f) return;
	echo = clampf(echo, 0, 1);
	if (d > 0) {
		float f = echo / d;
		r.wet = std::min(0.9f, r.wet * f);
		r.echoMix = std::min(0.8f, r.echoMix * f);
	} else if (echo > 0) {
		r.room = 0.75f; r.size = 1.2f; r.damp = 0.4f; r.predelayMs = 20;
		r.wet = 0.7f * echo;
	}
}

float tailSeconds(const Recipe &r) {
	float t = 0;
	if (r.wet > 0) t += 0.4f + 2.2f * r.room * r.size;
	if (r.echoMix > 0 && r.echoFb > 0) t += r.echoMs * 0.001f * std::min(8.0f, std::log(0.01f) / std::log(r.echoFb));
	if (r.chorusVoices > 0 || r.vibMs > 0 || r.combMs > 0) t += 0.05f;
	return std::min(t, 6.0f);
}

// One effect's sound chain (everything after pitch/time), per sample.
struct Chain {
	Recipe r;
	float sr = 44100;
	Osc ring, trem, vibLfo;
	Delay comb, vib, chorus, echo;
	Osc chorusLfo[4];
	Biquad hp[2], lp[2], pk, echoFilter;
	float crushPhase = 1, crushHeld = 0, crushQ = 0;
	float driveK = 0, driveNorm = 1;
	Reverb rev;
	Rng rng;
	float crackleEnv = 0, crackleSign = 1, hissLp = 0;
	Biquad breathHp;
	float breathEnv = 0;
	float sqEnv = 0, sqBurst = 0, sqAtt = 0, sqRel = 0;
	bool sqOpen = false;
	size_t sqQuiet = 0;
	float gain = 1;

	void init(const Recipe &rec, float sampleRate, uint32_t seed) {
		r = rec; sr = sampleRate; rng = Rng(seed);
		if (r.ringMix > 0) ring.set(sr, r.ringHz);
		if (r.tremDepth > 0) trem.set(sr, r.tremHz);
		if (r.combMs > 0) comb.init(size_t(r.combMs * 0.001f * sr) + 2);
		if (r.vibMs > 0) { vib.init(size_t(2 * r.vibMs * 0.001f * sr + 0.002f * sr) + 4); vibLfo.set(sr, r.vibHz); }
		if (r.chorusVoices > 0) {
			chorus.init(size_t((15 + 5 * r.chorusVoices + 2 * r.chorusMs) * 0.001f * sr) + 4);
			for (int v = 0; v < r.chorusVoices && v < 4; ++v)
				chorusLfo[v].set(sr, r.chorusRate * (1 + 0.37f * v), 0.25f * v);
		}
		for (int s = 0; s < 2; ++s) {
			if (r.hpHz > 0) hp[s].highpass(sr, r.hpHz);
			if (r.lpHz > 0) lp[s].lowpass(sr, r.lpHz);
		}
		if (r.peakDb != 0) pk.peak(sr, r.peakHz, r.peakQ, r.peakDb);
		if (r.crushBits > 0) crushQ = float(1 << (r.crushBits - 1));
		if (r.drive > 0) { driveK = 1 + r.drive * 15; driveNorm = 1 / std::tanh(driveK * 0.5f); }
		if (r.echoMix > 0) { echo.init(size_t(r.echoMs * 0.001f * sr) + 4); echoFilter.lowpass(sr, r.echoLp); }
		if (r.wet > 0) rev.init(sr, r.room, r.size, r.damp, r.wet, r.predelayMs);
		if (r.breath > 0) breathHp.highpass(sr, 2500);
		if (r.squelch > 0) { sqAtt = 1 - std::exp(-1 / (0.005f * sr)); sqRel = 1 - std::exp(-1 / (0.06f * sr)); }
		gain = std::pow(10.0f, r.gainDb / 20);
	}

	float operator()(float x) {
		if (r.ringMix > 0) x *= (1 - r.ringMix) + r.ringMix * ring.sin();
		if (r.combMs > 0) {
			float y = x + r.combFb * comb.tap(r.combMs * 0.001f * sr);
			comb.push(y);
			x = y * (1 - r.combFb * 0.5f);
		}
		if (r.drive > 0) x = std::tanh(driveK * x) * driveNorm * 0.5f;
		if (r.squelch > 0) { // gate opens on speech (short click), closes after 150 ms of quiet (longer burst)
			float a = std::fabs(x);
			sqEnv += (a > sqEnv ? sqAtt : sqRel) * (a - sqEnv);
			if (!sqOpen && sqEnv > 0.03f) { sqOpen = true; sqBurst = 0.3f * r.squelch; sqQuiet = 0; }
			else if (sqOpen) {
				sqQuiet = sqEnv < 0.012f ? sqQuiet + 1 : 0;
				if (sqQuiet > size_t(0.15f * sr)) { sqOpen = false; sqBurst = r.squelch; }
			}
			if (sqBurst > 1e-4f) { x += sqBurst * rng.bi(); sqBurst *= 1 - 1 / (0.025f * sr); }
		}
		if (r.crushBits > 0) {
			crushPhase += r.crushHz / sr;
			if (crushPhase >= 1) { crushPhase -= 1; crushHeld = std::round(x * crushQ) / crushQ; }
			x = crushHeld;
		}
		for (int s = 0; s < r.filterStages && s < 2; ++s) {
			if (r.hpHz > 0) x = hp[s](x);
			if (r.lpHz > 0) x = lp[s](x);
		}
		if (r.peakDb != 0) x = pk(x);
		if (r.breath > 0) {
			breathEnv += 0.002f * (std::fabs(x) - breathEnv);
			x += r.breath * 4 * breathEnv * breathHp(rng.bi());
		}
		if (r.tremDepth > 0) x *= 1 - r.tremDepth * 0.5f * (1 + trem.sin());
		if (r.vibMs > 0) {
			vib.push(x);
			float center = r.vibMs * 0.001f * sr + 0.001f * sr;
			x = vib.tap(center + r.vibMs * 0.001f * sr * vibLfo.sin());
		}
		if (r.chorusVoices > 0) {
			chorus.push(x);
			float sum = 0;
			for (int v = 0; v < r.chorusVoices && v < 4; ++v) {
				float base = (15 + 5 * v) * 0.001f * sr;
				sum += chorus.tap(base + r.chorusMs * 0.001f * sr * (0.5f + 0.5f * chorusLfo[v].sin()));
			}
			x = x * (1 - r.chorusMix * 0.5f) + r.chorusMix * sum / float(r.chorusVoices);
		}
		if (r.echoMix > 0) {
			float e = echo.tap(r.echoMs * 0.001f * sr);
			echo.push(x + r.echoFb * echoFilter(e));
			x += r.echoMix * e;
		}
		if (r.wet > 0) x = x * (1 - r.wet * 0.5f) + rev(x) * r.wet * 3;
		if (r.hiss > 0) { hissLp += 0.5f * (rng.bi() - hissLp); x += r.hiss * hissLp; }
		if (r.crackle > 0) {
			if (rng.uni() < r.crackle * 12.0f / sr) { crackleEnv = 0.15f + 0.25f * rng.uni(); crackleSign = rng.bi() > 0 ? 1.f : -1.f; }
			x += crackleSign * crackleEnv * rng.uni();
			crackleEnv *= 0.9f;
		}
		return x * gain;
	}
};

// ---------------------------------------------------------------- ambience generators

struct AmbienceGen {
	Ambience kind = Ambience::None;
	float sr = 44100;
	Rng rng;
	Biquad f1, f2, f3;
	Osc l1, l2, l3, s1, s2, s3;
	float brown = 0, env = 0, drop = 0, dropPhase = 0, dropInc = 0, burst = 0, lfoState = 0, lfoTarget = 0;
	size_t n = 0;
	float level = 0.2f, trim = 1;

	// gain: 1 → level 1 ≈ −26 dBFS RMS (a voice at the spike's level); the renderer lifts it with the voice to the output target.
	void init(Ambience a, float sampleRate, uint32_t seed, float lvl, float gain = 1) {
		kind = a; sr = sampleRate; rng = Rng(seed); level = lvl; n = 0;
		// per-sound trim so every background sits near -14 dBFS RMS at level 4 (measured on the spike renders)
		static const float trims[] = {1, 1.6f, 0.8f, 0.7f, 1.0f, 0.56f, 1.6f};
		trim = trims[int(a)] * 0.25f * gain;
		switch (a) {
		case Ambience::Rain: f1.highpass(sr, 400); f2.lowpass(sr, 8000); break;
		case Ambience::Wind: f1.lowpass(sr, 600, 2.0f); f2.highpass(sr, 150); l1.set(sr, 0.13f); l2.set(sr, 0.07f, 0.3f); break;
		case Ambience::Ocean: f1.lowpass(sr, 1200); f2.highpass(sr, 60); l1.set(sr, 0.08f); break;
		case Ambience::Space:
			s1.set(sr, 55); s2.set(sr, 82.5f); s3.set(sr, 110.3f); l1.set(sr, 0.05f); l2.set(sr, 0.11f, 0.5f);
			f1.lowpass(sr, 900, 4.0f); break;
		case Ambience::Fan: f1.lowpass(sr, 800); f2.highpass(sr, 40); s1.set(sr, 100); s2.set(sr, 200); l1.set(sr, 18); break;
		case Ambience::RadioStatic: f1.highpass(sr, 1000); f2.lowpass(sr, 5000); s1.set(sr, 50); l1.set(sr, 0.3f); break;
		default: break;
		}
	}

	float next() {
		float x = 0, w = rng.bi();
		switch (kind) {
		case Ambience::Rain: {
			x = f2(f1(w)) * 0.35f;
			if (rng.uni() < 40.0f / sr) { drop = 0.15f + 0.25f * rng.uni(); dropInc = (2000 + 3000 * rng.uni()) / sr; dropPhase = 0; }
			if (drop > 1e-4f) { x += drop * std::sin(kTwoPi * dropPhase); dropPhase += dropInc; drop *= 0.995f; }
			break;
		}
		case Ambience::Wind: {
			float m = 0.5f + 0.3f * l1.sin() + 0.2f * l2.sin();
			if ((n & 63) == 0) f1.lowpass(sr, 250 + 900 * m, 2.0f);
			x = f2(f1(w)) * (0.4f + 0.8f * m) * 1.6f;
			break;
		}
		case Ambience::Ocean: {
			brown = 0.995f * brown + 0.05f * w;
			float swell = 0.5f + 0.5f * l1.sin();
			swell = swell * swell;
			x = f2(f1(brown * 2.5f)) * (0.15f + swell) + w * 0.03f * swell;
			break;
		}
		case Ambience::Space: {
			float a = 0.6f + 0.4f * l1.sin();
			x = 0.25f * (s1.sin() + 0.7f * s2.sin() * a + 0.5f * s3.sin() * (1 - a));
			if ((n & 63) == 0) f1.lowpass(sr, 300 + 700 * (0.5f + 0.5f * l2.sin()), 4.0f);
			x += f1(w) * 0.15f;
			break;
		}
		case Ambience::Fan: {
			brown = 0.99f * brown + 0.1f * w;
			x = f2(f1(brown)) * 1.2f * (1 - 0.15f * (0.5f + 0.5f * l1.sin())) + 0.04f * s1.sin() + 0.02f * s2.sin();
			break;
		}
		case Ambience::RadioStatic: {
			x = f2(f1(w)) * 0.35f;
			if (rng.uni() < 3.0f / sr) burst = 1;
			x += burst * w * 0.5f;
			burst *= 0.9995f;
			x += 0.03f * s1.sin() * (0.5f + 0.5f * l1.sin());
			break;
		}
		default: break;
		}
		++n;
		return x * level * trim;
	}
};

// ---------------------------------------------------------------- streaming input

// Sliding window over a lazily filled stream: span(from, to) returns contiguous floats for [from, to). Reads past `length`
// are zeros. Requests move forward (Signalsmith reads its input in order); samples before the last `from` are dropped, so a
// 10-minute input never sits in memory as floats (S1: 106 MB).
struct Window {
	std::function<void(size_t at, size_t n, float *dst)> fill;
	size_t length = 0;
	std::vector<float> buf;
	size_t base = 0; // buf[0] = stream[base]

	const float *span(size_t from, size_t to) {
		if (to < from) to = from;
		if (from < base) from = base; // never happens with in-order readers; keep memory-safe
		if (from > base + buf.size()) { buf.clear(); base = from; }
		else if (from - base > 32768) { buf.erase(buf.begin(), buf.begin() + long(from - base)); base = from; }
		size_t have = base + buf.size();
		if (to > have) {
			buf.resize(to - base);
			size_t realEnd = std::min(to, length);
			if (realEnd > have) fill(have, realEnd - have, buf.data() + (have - base));
			size_t z0 = std::max(have, realEnd);
			if (to > z0) std::fill(buf.begin() + long(z0 - base), buf.end(), 0.0f);
		}
		if (buf.empty()) buf.push_back(0.0f), base = from; // a valid pointer for zero-length spans
		return buf.data() + (from - base);
	}
};

// ---------------------------------------------------------------- pitch/time stage

using Stretch = signalsmith::stretch::SignalsmithStretch<float>;

struct MonoIn {
	const float *p;
	struct Ch { const float *p; float operator[](int i) const { return p[i]; } };
	Ch operator[](int) const { return {p}; }
};
struct MonoOut {
	float *p;
	float *operator[](int) const { return p; }
};

// Chunked equivalent of SignalsmithStretch::exact(): same input→output time map, output pulled in pieces.
struct StretchCore {
	Stretch st;
	Window in;
	size_t inLen = 0, outLen = 0, flushStart = 0, pos = 0;
	double rate = 1, k = 1;
	int seekLen = 0;
	bool bypass = false;
	std::vector<float> tail;

	explicit StretchCore(long seed) : st(seed) {}

	// in.fill / in.length must be set before.
	void init(size_t n, float sr, float semis, float formantSemis, bool formantComp, float speed, int quality) {
		rate = speed;
		inLen = n;
		outLen = size_t(std::llround(double(n) / rate));
		bypass = isBypass(semis, formantSemis, speed);
		if (bypass) return;
		if (quality > 0) st.presetDefault(1, sr);
		else st.configure(1, int(sr * 0.1f), int(sr * 0.04f), false);
		if (semis != 0) st.setTransposeSemitones(semis, 8000.0f / sr);
		if (formantSemis != 0 || formantComp) st.setFormantSemitones(formantSemis, formantComp);
		st.setFormantBase(0);
		seekLen = st.outputSeekLength(float(rate));
		if (inLen < size_t(seekLen) + 1) { // tiny input: zero-pad (the window reads zeros past its length)
			inLen = size_t(seekLen) * 2 + 2;
			outLen = size_t(std::llround(double(inLen) / rate));
		}
		st.outputSeek(MonoIn{in.span(0, size_t(seekLen))}, seekLen);
		long fs = long(outLen) - long(seekLen / rate);
		flushStart = size_t(std::max(0L, fs));
		k = flushStart > 0 ? double(inLen - size_t(seekLen)) / double(flushStart) : 0;
	}

	void render(float *out, size_t n) {
		if (bypass) {
			const float *s = in.span(pos, pos + n); // zeros past the input
			std::copy(s, s + n, out);
			pos += n;
			return;
		}
		size_t done = 0;
		while (done < n && pos < outLen) {
			if (pos < flushStart) {
				size_t m = std::min(n - done, flushStart - pos);
				size_t in0 = size_t(seekLen) + size_t(std::llround(double(pos) * k));
				size_t in1 = size_t(seekLen) + size_t(std::llround(double(pos + m) * k));
				in1 = std::min(in1, inLen);
				if (in1 < in0) in1 = in0;
				st.process(MonoIn{in.span(in0, in1)}, int(in1 - in0), MonoOut{out + done}, int(m));
				pos += m; done += m;
			} else {
				if (tail.empty() && outLen > flushStart) {
					tail.assign(outLen - flushStart, 0.0f);
					st.flush(MonoOut{tail.data()}, int(tail.size()), float(rate));
				}
				size_t m = std::min(n - done, outLen - pos);
				std::copy(tail.begin() + long(pos - flushStart), tail.begin() + long(pos - flushStart + m), out + done);
				pos += m; done += m;
			}
		}
		for (; done < n; ++done) out[done] = 0;
	}
	static bool isBypass(float semis, float formantSemis, float speed) { // formantComp alone is a no-op
		return semis == 0 && formantSemis == 0 && std::fabs(speed - 1) < 1e-6f;
	}
};

// 63-tap windowed-sinc low-pass at a quarter of the high rate (Kaiser β 8, −6 dB at 0.235·fs ≈ 10.4 kHz @ 44.1k):
// anti-alias for 2:1 decimation and image filter for 1:2 interpolation.
struct HalfBand {
	static constexpr int N = 63, C = 31;
	float h[N];
	HalfBand() {
		auto bessel0 = [](double x) { double s = 1, t = 1; for (int k = 1; k < 30; ++k) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; } return s; };
		const double fc = 0.235, beta = 8;
		double sum = 0, hd[N];
		for (int k = 0; k < N; ++k) {
			double t = k - C, sinc = t == 0 ? 2 * fc : std::sin(2 * 3.14159265358979 * fc * t) / (3.14159265358979 * t);
			double r = double(k - C) / C;
			hd[k] = sinc * bessel0(beta * std::sqrt(std::max(0.0, 1 - r * r))) / bessel0(beta);
			sum += hd[k];
		}
		for (int k = 0; k < N; ++k) h[k] = float(hd[k] / sum);
	}
};

// Pitch/time voice over a streamed input. At 32 kHz and above the stretch runs at half the sample rate (voice energy above
// ~10 kHz is dropped for pitch-shifted effects only): Signalsmith's cost halves, which keeps a 10 s render under 1 s on the A13.
struct StretchVoice {
	static constexpr size_t kPad = 64; // srcWin index = input index + kPad (the decimator looks before sample 0)
	StretchCore core;
	bool half = false, bypass = false;
	size_t outLen = 0, hiPos = 0;
	std::function<void(size_t, size_t, float *)> input; // reads the (gain-free) input
	size_t srcLen = 0;
	Window srcWin;               // half mode: input samples feeding the decimator
	std::vector<float> loBuf;    // produced low-rate output, loBuf[0] has index loBase − loLead
	size_t loBase = 0, loMade = 0, loLead = 0;
	std::vector<float> tmp;
	std::vector<float> ph[2];
	HalfBand hb;
	float gain = 1;

	explicit StretchVoice(long seed) : core(seed) {}

	void init(std::function<void(size_t, size_t, float *)> read, size_t n, float sr, float semis, float formantSemis,
	          bool formantComp, float speed, int quality, bool allowHalf) {
		input = std::move(read);
		srcLen = n;
		outLen = size_t(std::llround(double(n) / speed));
		bypass = StretchCore::isBypass(semis, formantSemis, speed);
		half = allowHalf && !bypass && sr >= 32000;
		if (!half) {
			core.in.fill = input;
			core.in.length = n;
			core.init(n, sr, semis, formantSemis, formantComp, speed, quality);
			return;
		}
		srcWin.length = n + kPad;
		srcWin.fill = [this](size_t at, size_t m, float *dst) { // shifted by kPad: indices < kPad are before the input
			size_t i = 0;
			for (; i < m && at + i < kPad; ++i) dst[i] = 0;
			if (i < m) input(at + i - kPad, m - i, dst + i);
		};
		// centred FIR, no delay: lo[j] = Σ h[k] x[2j + C − k]
		core.in.length = n / 2;
		core.in.fill = [this](size_t at, size_t m, float *dst) { decimate(at, m, dst); };
		for (int p = 0; p < 2; ++p) { // polyphase image filter: even/odd output phases use alternate taps
			ph[p].clear();
			for (int k = p; k < HalfBand::N; k += 2) ph[p].push_back(2 * hb.h[k]);
		}
		core.init(n / 2, sr / 2, semis, formantSemis, formantComp, speed, quality);
		loBuf.assign(HalfBand::N, 0.0f); // leading zeros = history before the first sample
		loBase = 0; loMade = 0; loLead = HalfBand::N;
	}

	void decimate(size_t at, size_t m, float *dst) {
		// x indices needed: 2·at + C − (N−1) … 2·(at+m−1) + C, i.e. srcWin [2·at + C − N + 1 + kPad, 2·(at+m−1) + C + 1 + kPad)
		size_t lo0 = 2 * at + HalfBand::C + kPad - (HalfBand::N - 1);
		size_t lo1 = 2 * (at + m - 1) + HalfBand::C + 1 + kPad;
		const float *x = srcWin.span(lo0, lo1);
		for (size_t j = 0; j < m; ++j) {
			const float *c = x + (2 * j + HalfBand::N - 1); // = x index 2(at+j) + C
			float acc = 0;
			for (int k = 0; k < HalfBand::N; ++k) acc += hb.h[k] * c[-k];
			dst[j] = acc;
		}
	}

	void produceUpTo(size_t i) { // make low-rate output index i available (zeros past the end)
		while (loMade <= i) {
			size_t want = 2048;
			tmp.resize(want);
			if (core.pos < core.outLen) core.render(tmp.data(), want); // pads with zeros past its end
			else std::fill(tmp.begin(), tmp.end(), 0.0f);
			loBuf.insert(loBuf.end(), tmp.begin(), tmp.end());
			loMade += want;
		}
	}

	void render(float *out, size_t n) {
		if (!half) { core.render(out, n); return; }
		size_t end = std::min(outLen, hiPos + n);
		if (end > hiPos) produceUpTo((end - 1 + HalfBand::C) / 2 + 1);
		size_t q = 0;
		for (; hiPos < end; ++q, ++hiPos) {
			// y[i] = Σ_k 2h[k] u[i + C − k], u[2j] = lo[j]: only taps with (i + C − k) even contribute
			size_t base = hiPos + HalfBand::C;
			int p = int(base & 1);
			const float *L = loBuf.data() + (loLead + (base - size_t(p)) / 2 - loBase);
			const std::vector<float> &taps = ph[p];
			float acc = 0;
			for (size_t t = 0; t < taps.size(); ++t) acc += taps[t] * L[-long(t)];
			out[q] = acc;
		}
		for (; q < n; ++q) out[q] = 0;
		size_t oldest = (hiPos + HalfBand::C) / 2; // drop low-rate samples no longer needed (keep N of history)
		if (oldest > loBase + 8192) {
			size_t drop = oldest - loBase - HalfBand::N;
			loBuf.erase(loBuf.begin(), loBuf.begin() + long(drop));
			loBase += drop;
		}
	}
};

const char *kEffectNames[] = {
	"chipmunk", "giant", "monster", "kid", "higher_voice", "deeper_voice", "zombie",
	"robot", "alien", "cyborg", "8bit",
	"cave", "cathedral", "stadium", "bathroom", "canyon_echo",
	"old_phone", "walkie_talkie", "megaphone", "gramophone",
	"underwater", "reverse", "ghost", "choir", "wobble",
	"none"};
const char *kAmbienceNames[] = {"none", "rain", "wind", "ocean", "space", "fan", "radio_static"};

// Echo slider defaults (product: "Echo 0…100 %"), one per effect in enum order = src/domain/effects.ts (lane J): recipe reverb
// wet / 0.7, so applyEcho gives wet = 0.7 × echo for every voice (and scales the echo-delay mix with it).
const float kDefaultEcho[kEffectCount + 1] = {
	0, 0.17f, 0.14f, 0, 0, 0, 0.29f,    // character
	0, 0.21f, 0.17f, 0,                 // machine
	0.5f, 0.43f, 0.5f, 0.64f, 0.21f,    // places
	0, 0, 0.17f, 0,                     // devices
	0.43f, 0.21f, 0.43f, 0.43f, 0,      // weird
	0};                                 // none

// Make-up gain per effect (dB): kOutputLufs − (loudness of the effect's output for an input at kEffectInputLufs), median of
// the 4 test voices — `warble-cli calibrate` prints this table, `calibrate --check` the result (modules/warble-dsp/RESULTS.md);
// one correction pass for the effects the limiter squeezes while measuring (Monster, Zombie, Megaphone, phones).
const float kMakeupDb[kEffectCount + 1] = {
	14.4f, 9.4f, 1.6f, 12.8f, 12.2f, 10.4f, 2.0f, // character
	11.4f, 18.1f, 17.5f, 6.5f,                    // machine
	10.7f, 10.0f, 9.9f, 10.0f, 11.2f,             // places
	6.8f, 7.1f, 3.8f, 7.9f,                       // devices
	11.6f, 11.5f, 12.3f, 11.7f, 12.3f,            // weird
	11.0f};                                       // none (the original)

struct Combined { // both layers folded into one stretch + 1–2 chains
	Recipe chain[2];
	int chains = 0;
	float semis = 0, formant = 0, speed = 1, volume = 1, makeup = 0;
	bool comp = false, rev = false;
	ExtraVoice extra[4] = {};
	int extras = 0;
};

Combined combine(const Settings &s) {
	Combined c;
	int n = std::min(std::max(s.layerCount, 0), 2);
	for (int i = 0; i < n; ++i) {
		const Layer &l = s.layers[i];
		Effect e = l.effect;
		if (int(e) < 0 || int(e) > kEffectCount) e = Effect::None;
		Recipe r = recipeFor(e);
		applyEcho(r, e, l.echo);
		c.semis += r.semis + clampf(l.pitch, -24, 24);
		c.formant += r.formantSemis;
		c.comp = c.comp || r.formantComp;
		c.speed *= r.speed * clampf(l.speed, 0.25f, 4);
		c.rev = c.rev || r.reverse;
		c.volume *= clampf(l.volume, 0, 4);
		c.makeup += kMakeupDb[int(e)] - (i > 0 ? kOutputLufs - kEffectInputLufs : 0); // stacked: both level changes, one lift
		for (auto &ev : r.extra) if (ev.gain > 0 && c.extras < 4) c.extra[c.extras++] = ev;
		c.chain[c.chains++] = r;
	}
	if (n == 0) c.makeup = kMakeupDb[int(Effect::None)];
	c.speed = clampf(c.speed, 0.25f, 4);
	return c;
}

size_t tailFrames(const Combined &c, float sr) {
	float t = 0;
	for (int i = 0; i < c.chains; ++i) t += tailSeconds(c.chain[i]);
	return size_t(t * sr);
}

} // namespace

const char *effectName(Effect e) {
	int i = int(e);
	return i >= 0 && i <= kEffectCount ? kEffectNames[i] : "?";
}
Effect effectFromName(const char *name) {
	if (!name) return Effect::Count;
	for (int i = 0; i <= kEffectCount; ++i) if (std::strcmp(name, kEffectNames[i]) == 0) return Effect(i);
	return Effect::Count;
}
const char *ambienceName(Ambience a) {
	int i = int(a);
	return i >= 0 && i < int(Ambience::Count) ? kAmbienceNames[i] : "?";
}
Ambience ambienceFromName(const char *name) {
	if (!name) return Ambience::Count;
	for (int i = 0; i < int(Ambience::Count); ++i) if (std::strcmp(name, kAmbienceNames[i]) == 0) return Ambience(i);
	return Ambience::Count;
}
float defaultEcho(Effect e) { int i = int(e); return i >= 0 && i <= kEffectCount ? kDefaultEcho[i] : 0; }
float makeupDb(Effect e) { int i = int(e); return i >= 0 && i <= kEffectCount ? kMakeupDb[i] : 0; }

// ---------------------------------------------------------------- loudness

Analysis analyze(const Source &in, int sampleRate, int threads) {
	const size_t n = in.frames();
	const float sr = float(sampleRate);
	const size_t hop = std::max<size_t>(1, size_t(sampleRate) / 10); // 100 ms sub-blocks, 400 ms blocks (75 % overlap)
	const size_t subs = (n + hop - 1) / hop;
	Analysis a;
	if (n == 0) return a;
	// Fixed slices (a function of the length only) so the result is the same whatever the thread count; threads take
	// slices round-robin.
	const int S = std::min(8, int(n / 200000) + 1);
	// At 32 kHz and above the K-weighted energy is measured on pair averages (half rate): half the work, speech loudness
	// within ~0.2 dB, and the same measure everywhere (calibration included).
	const bool halfRate = sampleRate >= 32000;
	const float fr = halfRate ? sr / 2 : sr;
	if (threads <= 0) threads = int(std::min(8u, std::max(1u, std::thread::hardware_concurrency())));
	const int T = std::max(1, std::min(threads, S));
	std::vector<std::vector<double>> energy(size_t(S), std::vector<double>(subs, 0.0));
	std::vector<float> peaks(size_t(S), 0.0f);
	auto slice = [&](int t) {
		size_t s0 = n * size_t(t) / size_t(S), s1 = n * size_t(t + 1) / size_t(S);
		if (halfRate) { s0 &= ~size_t(1); s1 = t + 1 == S ? n : (s1 & ~size_t(1)); }
		size_t warm = std::min<size_t>(s0, 4096); // filters settle on the samples before the slice
		Biquad shelf, hp;
		shelf.highshelf(fr, 1681.97f, 0.7072f, 3.99984f); // ITU-R BS.1770 stage 1 (re-derived for any rate)
		hp.highpass(fr, 38.1355f, 0.5003f);              // stage 2 (RLB)
		std::vector<float> buf(4096);
		std::vector<double> &e = energy[size_t(t)];
		float pk = 0;
		for (size_t at = s0 - warm; at < s1;) {
			size_t m = std::min<size_t>(buf.size(), s1 - at);
			in.read(at, m, buf.data());
			if (halfRate) { // buf[i] for odd i is skipped below; even i holds the pair average, peak taken on both
				for (size_t i = 0; i + 1 < m; i += 2) {
					float a0 = buf[i], a1 = buf[i + 1];
					pk = std::max(pk, std::max(std::fabs(a0), std::fabs(a1)));
					buf[i] = 0.5f * (a0 + a1);
				}
				if (m & 1) pk = std::max(pk, std::fabs(buf[m - 1]));
			}
			const size_t step = halfRate ? 2 : 1;
			size_t i = 0;
			while (i < m) {
				size_t g = at + i;
				if (g < s0) { // warm-up: filter only
					size_t k = std::min(m, i + (s0 - g));
					for (; i < k; i += step) hp(shelf(buf[i]));
					i = k;
					continue;
				}
				size_t sb = g / hop; // one division per 100 ms sub-block, not per sample
				size_t k = std::min(m, i + ((sb + 1) * hop - g));
				float acc = 0, pl = pk;
				if (halfRate) {
					for (; i < k; i += 2) { float y = hp(shelf(buf[i])); acc += 2 * y * y; }
				} else {
					for (; i < k; ++i) {
						float x = buf[i], y = hp(shelf(x));
						acc += y * y;
						pl = std::max(pl, std::fabs(x));
					}
				}
				i = k;
				e[sb] += double(acc);
				pk = pl;
			}
			at += m;
		}
		peaks[size_t(t)] = pk;
	};
	auto work = [&](int w) { for (int t = w; t < S; t += T) slice(t); };
	if (T == 1) work(0);
	else {
		std::vector<std::thread> ts;
		for (int t = 1; t < T; ++t) ts.emplace_back(work, t);
		work(0);
		for (auto &th : ts) th.join();
	}
	std::vector<double> sub(subs, 0.0);
	for (int t = 0; t < S; ++t) {
		for (size_t i = 0; i < subs; ++i) sub[i] += energy[size_t(t)][i];
		a.peak = std::max(a.peak, peaks[size_t(t)]);
	}
	std::vector<double> blocks;
	if (subs < 4) {
		double s = 0;
		for (double v : sub) s += v;
		blocks.push_back(s / double(n));
	} else {
		for (size_t k = 0; k + 4 <= subs; ++k) {
			size_t len = std::min(n, (k + 4) * hop) - k * hop;
			blocks.push_back((sub[k] + sub[k + 1] + sub[k + 2] + sub[k + 3]) / double(len));
		}
	}
	auto lufs = [](double z) { return z > 0 ? -0.691 + 10 * std::log10(z) : -200.0; };
	double sum = 0; size_t cnt = 0;
	for (double z : blocks) if (lufs(z) > -70) { sum += z; ++cnt; }
	if (cnt == 0) { a.loudness = -70; return a; }
	double rel = lufs(sum / double(cnt)) - 10;
	double sum2 = 0; size_t cnt2 = 0;
	for (double z : blocks) if (lufs(z) > -70 && lufs(z) > rel) { sum2 += z; ++cnt2; }
	a.loudness = float(lufs(sum2 / double(std::max<size_t>(cnt2, 1))));
	return a;
}

// ---------------------------------------------------------------- Renderer

struct Renderer::Impl {
	const Source *in = nullptr;
	float sr = 44100;
	Combined c;
	std::vector<std::unique_ptr<StretchVoice>> voices;
	Chain chains[2];
	int nChains = 0;
	AmbienceGen amb;
	bool hasAmb = false;
	size_t full = 0, start = 0, total = 0, pos = 0, stretchLen = 0, inStart = 0, inLen = 0;
	size_t fadeIn = 0, fadeOut = 0;
	float preGain = 1, voiceGain = 1;
	Limiter lim;
	bool primed = false;
	bool threads = false;
	std::vector<std::vector<float>> scratch;
	std::vector<float> pre;

	void readInput(size_t at, size_t n, float *dst) const { // segment-relative, reversed when the voice says so
		const size_t N = in->frames();
		if (!c.rev) { in->read(inStart + at, n, dst); return; }
		size_t hiExcl = N - (inStart + at); // reversed index i ↔ original N − 1 − i
		in->read(hiExcl - n, n, dst);
		std::reverse(dst, dst + n);
	}

	// Pre-limiter samples for positions [pos, pos + n) (zeros past the end).
	void produce(float *out, size_t n, size_t at) {
		std::fill(out, out + n, 0.0f);
		size_t valid = at < total ? std::min(n, total - at) : 0;
		size_t nv = at < stretchLen ? std::min(valid, stretchLen - at) : 0;
		if (nv > 0) {
			scratch.resize(voices.size());
			for (auto &s : scratch) s.resize(nv);
			std::vector<std::thread> workers;
			for (size_t v = 1; v < voices.size(); ++v) {
				if (threads) workers.emplace_back([this, v, nv] { voices[v]->render(scratch[v].data(), nv); });
				else voices[v]->render(scratch[v].data(), nv);
			}
			voices[0]->render(scratch[0].data(), nv);
			for (auto &t : workers) t.join();
			for (size_t v = 0; v < voices.size(); ++v)
				for (size_t i = 0; i < nv; ++i) out[i] += voices[v]->gain * scratch[v][i];
		}
		for (size_t i = 0; i < valid; ++i) {
			float x = out[i] * preGain;
			for (int k = 0; k < nChains; ++k) x = chains[k](x);
			x *= voiceGain;
			size_t g = start + at + i; // global output position
			if (hasAmb) {
				float fi = std::min(1.0f, float(g) / (0.5f * sr)), fo = std::min(1.0f, float(full - g) / (0.5f * sr));
				x += amb.next() * fi * fo;
			}
			size_t p = at + i;
			if (p < fadeIn) x *= float(p) / float(fadeIn);
			if (full - g <= fadeOut) x *= float(full - g - 1) / float(fadeOut);
			out[i] = x;
		}
	}
};

size_t Renderer::outputFrames(size_t inFrames, int sampleRate, const Settings &s) {
	Combined c = combine(s);
	return size_t(std::llround(double(inFrames) / c.speed)) + tailFrames(c, float(sampleRate));
}

Renderer::Renderer(const Source &in, int sampleRate, const Settings &s, const Analysis &a, size_t startFrame, uint32_t seed)
	: impl(new Impl) {
	Impl &m = *impl;
	m.in = &in;
	m.sr = float(sampleRate);
	m.c = combine(s);
	const size_t N = in.frames();
	m.full = outputFrames(N, sampleRate, s);
	m.start = std::min(startFrame, m.full);
	m.total = m.full - m.start;
	m.inStart = std::min(N, size_t(std::llround(double(m.start) * m.c.speed)));
	m.inLen = N - m.inStart;
	m.stretchLen = std::min(m.total, size_t(std::llround(double(m.inLen) / m.c.speed)));

	// input level: loudness → kEffectInputLufs (the level the recipes were tuned at); spike mode: peak → −6 dBFS
	if (s.normalize) {
		float g = a.loudness > -69 ? kEffectInputLufs - a.loudness : 0;
		m.preGain = std::pow(10.0f, clampf(g, -20, 30) / 20);
	} else {
		m.preGain = a.peak > 1e-5f ? 0.5f / a.peak : 1.0f;
	}
	float lift = s.normalize ? (s.makeup ? m.c.makeup : kOutputLufs - kEffectInputLufs) : 0;
	m.voiceGain = std::pow(10.0f, lift / 20) * m.c.volume;

	if (m.inLen > 0) {
		auto reader = [&m](size_t at, size_t n, float *dst) { m.readInput(at, n, dst); };
		auto addVoice = [&](float semis, float g, long sd) {
			auto v = std::make_unique<StretchVoice>(sd);
			v->init(reader, m.inLen, m.sr, semis, m.c.formant, m.c.comp, m.c.speed, s.quality, s.halfRateStretch);
			v->gain = g;
			m.voices.push_back(std::move(v));
		};
		addVoice(m.c.semis, 1.0f, long(seed));
		for (int i = 0; i < m.c.extras; ++i) addVoice(m.c.semis + m.c.extra[i].semis, m.c.extra[i].gain, long(seed) + 17 + i);
	}
	m.nChains = m.c.chains;
	for (int i = 0; i < m.nChains; ++i) m.chains[i].init(m.c.chain[i], m.sr, seed * (i ? 5 : 3) + uint32_t(i ? 2 : 1));

	if (s.ambience != Ambience::None && s.ambience != Ambience::Count && s.ambienceLevel > 0) {
		m.hasAmb = true;
		// level 1 ≈ as loud as the voice: background rides the same +10 dB lift as a normalised voice
		float ambGain = s.normalize ? std::pow(10.0f, (kOutputLufs - kEffectInputLufs) / 20) : 1.0f;
		m.amb.init(s.ambience, m.sr, seed * 7 + 3, std::min(s.ambienceLevel, 1.0f), ambGain);
	}
	m.threads = s.threads;
	m.fadeIn = size_t((m.start == 0 ? 0.03f : 0.01f) * m.sr);
	m.fadeOut = size_t(0.03f * m.sr);
	m.lim.init(m.sr, kCeiling);
}

Renderer::~Renderer() = default;
size_t Renderer::fullFrames() const { return impl->full; }
size_t Renderer::startFrame() const { return impl->start; }
size_t Renderer::totalFrames() const { return impl->total; }
size_t Renderer::position() const { return impl->pos; }

size_t Renderer::render(float *out, size_t maxFrames) {
	Impl &m = *impl;
	size_t n = std::min(maxFrames, m.total - m.pos);
	if (n == 0) return 0;
	const size_t L = m.lim.L;
	if (!m.primed) { // the limiter looks L samples ahead: feed it the first L before writing anything
		m.pre.resize(L);
		m.produce(m.pre.data(), L, 0);
		for (size_t i = 0; i < L; ++i) m.lim(m.pre[i]);
		m.primed = true;
	}
	m.pre.resize(n);
	m.produce(m.pre.data(), n, m.pos + L);
	for (size_t i = 0; i < n; ++i) out[i] = m.lim(m.pre[i]);
	m.pos += n;
	return n;
}

std::vector<float> renderAll(const Source &in, int sampleRate, const Settings &s, size_t chunk) {
	Analysis a = analyze(in, sampleRate);
	Renderer r(in, sampleRate, s, a);
	std::vector<float> out(r.totalFrames());
	size_t at = 0;
	while (size_t got = r.render(out.data() + at, std::min(chunk, out.size() - at))) at += got;
	return out;
}

std::vector<float> makeAmbience(Ambience a, size_t frames, int sampleRate, uint32_t seed) {
	AmbienceGen g;
	g.init(a, float(sampleRate), seed, 4.0f); // full scale (≈ −14 dBFS RMS) for listening to the sound alone
	std::vector<float> out(frames);
	for (auto &x : out) x = g.next();
	return out;
}

} // namespace warble
