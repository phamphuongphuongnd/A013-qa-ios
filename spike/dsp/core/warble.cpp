// Warblebox DSP core (spike). See warble.h.
#include "warble.h"

#include "signalsmith-stretch/signalsmith-stretch.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <functional>
#include <thread>

namespace warble {
namespace {

constexpr float kPi = 3.14159265358979f;
constexpr float kTwoPi = 2 * kPi;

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
	float gainDb = 0;
};

Recipe recipeFor(Effect e) {
	Recipe r;
	switch (e) {
	case Effect::Chipmunk: r.semis = 7; r.speed = 1.15f; r.hpHz = 150; r.gainDb = -1; break;
	case Effect::Giant: r.semis = -6; r.speed = 0.88f; r.peakHz = 120; r.peakDb = 4; r.room = 0.5f; r.size = 1.3f; r.wet = 0.12f; break;
	case Effect::Monster:
		r.semis = -10; r.formantSemis = -3; r.formantComp = true; r.drive = 0.5f; r.lpHz = 3500;
		r.tremHz = 35; r.tremDepth = 0.25f; r.room = 0.3f; r.wet = 0.1f; break;
	case Effect::Kid: r.semis = 6; r.formantSemis = 5; r.formantComp = true; r.speed = 1.08f; break;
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
	case Effect::Bit8: r.semis = 2; r.crushBits = 5; r.crushHz = 6000; r.hpHz = 120; r.drive = 0.2f; r.gainDb = -2; break;
	case Effect::Cave:
		r.echoMs = 320; r.echoFb = 0.4f; r.echoMix = 0.3f; r.echoLp = 2500;
		r.room = 0.85f; r.size = 1.6f; r.damp = 0.7f; r.wet = 0.35f; r.lpHz = 2800; break;
	case Effect::Cathedral: r.room = 0.95f; r.size = 2.0f; r.damp = 0.15f; r.wet = 0.3f; r.predelayMs = 40; r.hpHz = 150; r.peakHz = 3000; r.peakDb = 3; break;
	case Effect::Stadium:
		r.room = 0.9f; r.size = 2.2f; r.damp = 0.5f; r.wet = 0.35f; r.echoMs = 450; r.echoFb = 0.3f; r.echoMix = 0.25f;
		r.hpHz = 120; r.peakHz = 2500; r.peakDb = 3; break;
	case Effect::Bathroom: r.room = 0.6f; r.size = 0.45f; r.damp = 0.1f; r.wet = 0.45f; r.peakHz = 800; r.peakDb = 3; r.predelayMs = 2; break;
	case Effect::CanyonEcho: r.echoMs = 600; r.echoFb = 0.4f; r.echoMix = 0.35f; r.echoLp = 3000; r.room = 0.5f; r.wet = 0.15f; break;
	case Effect::OldPhone:
		r.hpHz = 400; r.lpHz = 3200; r.filterStages = 2; r.drive = 0.4f; r.crushBits = 12; r.crushHz = 8000; r.hiss = 0.01f; r.gainDb = 2; break;
	case Effect::WalkieTalkie:
		r.hpHz = 500; r.lpHz = 2800; r.filterStages = 2; r.drive = 0.7f; r.crushBits = 8; r.crushHz = 11025; r.hiss = 0.02f; r.gainDb = 1; break;
	case Effect::Megaphone:
		r.hpHz = 600; r.lpHz = 4000; r.filterStages = 2; r.peakHz = 1800; r.peakDb = 6; r.drive = 0.85f;
		r.room = 0.2f; r.size = 0.5f; r.wet = 0.12f; break;
	case Effect::Gramophone:
		r.hpHz = 300; r.lpHz = 4500; r.peakHz = 1200; r.peakDb = 4; r.vibHz = 0.6f; r.vibMs = 1.5f; r.crackle = 0.25f;
		r.hiss = 0.006f; r.drive = 0.2f; break;
	case Effect::Underwater:
		r.lpHz = 500; r.filterStages = 2; r.vibHz = 2.2f; r.vibMs = 2.5f;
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

	void init(Ambience a, float sampleRate, uint32_t seed, float lvl) {
		kind = a; sr = sampleRate; rng = Rng(seed); level = lvl; n = 0;
		// per-sound trim so every background sits near -14 dBFS RMS at level 1 (measured on the spike renders)
		static const float trims[] = {1, 1.6f, 0.8f, 0.7f, 1.0f, 0.56f, 1.6f};
		trim = trims[int(a)] * 0.25f; // level 1 ≈ −26 dBFS RMS = a normalised voice; level 0.3 ≈ 10 dB under it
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
			// slowly wandering band of noise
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
	const float *src = nullptr;
	size_t inLen = 0, outLen = 0, flushStart = 0, pos = 0;
	double rate = 1, k = 1;
	int seekLen = 0;
	bool bypass = false;
	std::vector<float> padded, tail;
	std::function<void(size_t)> ensure; // called before reading src[0, n): lets the caller fill the input lazily

	explicit StretchCore(long seed) : st(seed) {}

	void init(const float *in, size_t n, float sr, float semis, float formantSemis, bool formantComp, float speed, int quality,
	          float blockMs, float intervalMs) {
		rate = speed;
		outLen = size_t(std::llround(double(n) / rate));
		bypass = isBypass(semis, formantSemis, speed);
		src = in; inLen = n;
		if (bypass) return;
		if (blockMs > 0 && intervalMs > 0) st.configure(1, int(sr * blockMs * 0.001f), int(sr * intervalMs * 0.001f), false);
		else if (quality > 0) st.presetDefault(1, sr);
		else st.configure(1, int(sr * 0.1f), int(sr * 0.04f), false);
		if (semis != 0) st.setTransposeSemitones(semis, 8000.0f / sr);
		if (formantSemis != 0 || formantComp) st.setFormantSemitones(formantSemis, formantComp);
		st.setFormantBase(0);
		seekLen = st.outputSeekLength(float(rate));
		if (inLen < size_t(seekLen) + 1) { // tiny input: zero-pad so the time map stays valid
			padded.assign(size_t(seekLen) * 2 + 2, 0.0f);
			if (ensure) ensure(n);
			std::copy(in, in + n, padded.begin());
			src = padded.data();
			inLen = padded.size();
			outLen = size_t(std::llround(double(inLen) / rate));
			ensure = nullptr;
		}
		if (ensure) ensure(size_t(seekLen));
		st.outputSeek(MonoIn{src}, seekLen);
		long fs = long(outLen) - long(seekLen / rate);
		flushStart = size_t(std::max(0L, fs));
		k = flushStart > 0 ? double(inLen - seekLen) / double(flushStart) : 0;
	}

	void render(float *out, size_t n) {
		if (bypass) {
			for (size_t i = 0; i < n; ++i) out[i] = pos + i < inLen ? src[pos + i] : 0.0f;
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
				if (ensure) ensure(in1);
				st.process(MonoIn{src + in0}, int(in1 - in0), MonoOut{out + done}, int(m));
				pos += m; done += m;
			} else {
				if (tail.empty() && outLen > flushStart) {
					tail.assign(outLen - flushStart, 0.0f);
					st.flush(MonoOut{tail.data()}, int(tail.size()), float(rate));
				}
				size_t m = std::min(n - done, outLen - pos);
				std::copy(tail.begin() + (pos - flushStart), tail.begin() + (pos - flushStart + m), out + done);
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

// Pitch/time voice. At 32 kHz and above the stretch runs at half the sample rate (voice energy above ~10 kHz is
// dropped for pitch-shifted effects only): Signalsmith's cost halves, which keeps a 10 s render under 1 s on the A13.
struct StretchVoice {
	StretchCore core;
	bool half = false, bypass = false;
	size_t outLen = 0, hiPos = 0;
	std::unique_ptr<float[]> lo; // decimated input (half mode), filled lazily (no up-front zeroing of minutes of audio)
	size_t loLen = 0;
	std::vector<float> loBuf;    // produced low-rate output, loBuf[0] has index loBase
	size_t loBase = 0, loMade = 0;
	std::vector<float> tmp;
	HalfBand hb;
	float gain = 1;

	explicit StretchVoice(long seed) : core(seed) {}

	void init(const float *in, size_t n, float sr, float semis, float formantSemis, bool formantComp, float speed, int quality,
	          float blockMs, float intervalMs, bool allowHalf) {
		outLen = size_t(std::llround(double(n) / speed));
		bypass = StretchCore::isBypass(semis, formantSemis, speed);
		half = allowHalf && !bypass && sr >= 32000;
		if (!half) {
			core.init(in, n, sr, semis, formantSemis, formantComp, speed, quality, blockMs, intervalMs);
			return;
		}
		// centred FIR, no delay: lo[j] = Σ h[k] x[2j + C − k], computed lazily as the stretch reads further
		src = in; srcLen = n; loFilled = 0;
		loLen = n / 2;
		lo.reset(new float[loLen]);
		core.ensure = [this](size_t upto) { decimateUpTo(upto); };
		// polyphase image filter: even/odd output phases use alternate taps
		for (int p = 0; p < 2; ++p) {
			ph[p].clear();
			for (int k = p; k < HalfBand::N; k += 2) ph[p].push_back(2 * hb.h[k]);
		}
		core.init(lo.get(), loLen, sr / 2, semis, formantSemis, formantComp, speed, quality, blockMs, intervalMs);
		loBuf.assign(HalfBand::N, 0.0f); // leading zeros = history before the first sample
		loBase = 0; loMade = 0; loLead = HalfBand::N;
	}

	std::vector<float> ph[2];
	size_t loLead = 0; // zeros in front of loBuf (index −loLead … −1)
	const float *src = nullptr;
	size_t srcLen = 0, loFilled = 0;

	void decimateUpTo(size_t upto) {
		upto = std::min(upto + 64, loLen);
		const long n = long(srcLen);
		for (size_t j = loFilled; j < upto; ++j) {
			long c = long(2 * j) + HalfBand::C; // x index for tap 0
			float acc = 0;
			if (c - (HalfBand::N - 1) >= 0 && c < n) {
				const float *x = src + c;
				for (int k = 0; k < HalfBand::N; ++k) acc += hb.h[k] * x[-k];
			} else {
				for (int k = 0; k < HalfBand::N; ++k) {
					long idx = c - k;
					if (idx >= 0 && idx < n) acc += hb.h[k] * src[idx];
				}
			}
			lo[j] = acc;
		}
		loFilled = std::max(loFilled, upto);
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
			// newest low-rate index used: (base − p) / 2, then going back one per tap
			const float *L = loBuf.data() + (loLead + (base - size_t(p)) / 2 - loBase);
			const std::vector<float> &taps = ph[p];
			float acc = 0;
			for (size_t t = 0; t < taps.size(); ++t) acc += taps[t] * L[-long(t)];
			out[q] = acc;
		}
		for (; q < n; ++q) out[q] = 0;
		// drop low-rate samples no longer needed (keep N of history)
		size_t oldest = (hiPos + HalfBand::C) / 2;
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

} // namespace

const char *effectName(Effect e) {
	int i = int(e);
	return i >= 0 && i <= kEffectCount ? kEffectNames[i] : "?";
}
Effect effectFromName(const char *name) {
	for (int i = 0; i <= kEffectCount; ++i) if (std::strcmp(name, kEffectNames[i]) == 0) return Effect(i);
	return Effect::Count;
}
const char *ambienceName(Ambience a) {
	int i = int(a);
	return i >= 0 && i < int(Ambience::Count) ? kAmbienceNames[i] : "?";
}
Ambience ambienceFromName(const char *name) {
	for (int i = 0; i < int(Ambience::Count); ++i) if (std::strcmp(name, kAmbienceNames[i]) == 0) return Ambience(i);
	return Ambience::Count;
}

// ---------------------------------------------------------------- Renderer

struct Renderer::Impl {
	float sr;
	std::vector<float> reversed;
	std::vector<std::unique_ptr<StretchVoice>> voices;
	std::vector<Chain> chains;
	AmbienceGen amb;
	bool hasAmb = false;
	size_t stretchLen = 0, total = 0, pos = 0, fadeLen = 0;
	float preGain = 1, outGain = 1;
	float limEnv = 0, limRelease = 0.999f;
	const float ceiling = 0.891f; // -1 dBFS
	std::vector<std::vector<float>> scratch;
	bool threads = true;
};

Renderer::Renderer(const float *input, size_t frames, int sampleRate, Effect effect, const Controls &c, uint32_t seed)
	: impl(new Impl) {
	Impl &m = *impl;
	m.sr = float(sampleRate);
	Recipe r1 = recipeFor(effect);
	bool stacked = c.second != Effect::None && c.second != Effect::Count && c.second != effect;
	Recipe r2 = stacked ? recipeFor(c.second) : Recipe{};

	// user reverb slider: drives the first chain's reverb (adds a hall if the effect has none)
	if (c.reverb >= 0) {
		if (r1.wet <= 0) { r1.room = 0.75f; r1.size = 1.2f; r1.damp = 0.4f; }
		r1.wet = std::min(std::max(c.reverb, 0.0f), 1.0f) * 0.7f;
	}
	float semis = r1.semis + (stacked ? r2.semis : 0) + c.pitchSemis;
	float formant = r1.formantSemis + (stacked ? r2.formantSemis : 0);
	bool comp = r1.formantComp || (stacked && r2.formantComp);
	float speed = r1.speed * (stacked ? r2.speed : 1) * std::min(std::max(c.speed, 0.25f), 4.0f);
	bool rev = r1.reverse != (stacked && r2.reverse);

	// normalise the input peak to -6 dBFS before the effect (recordings vary a lot in level)
	float peak = 0;
	for (size_t i = 0; i < frames; ++i) peak = std::max(peak, std::fabs(input[i]));
	m.preGain = peak > 1e-5f ? 0.5f / peak : 1.0f;

	const float *src = input;
	if (rev) {
		m.reversed.assign(input, input + frames);
		std::reverse(m.reversed.begin(), m.reversed.end());
		src = m.reversed.data();
	}
	auto addVoice = [&](float s, float g, long sd) {
		auto v = std::make_unique<StretchVoice>(sd);
		v->init(src, frames, m.sr, s, formant, comp, speed, c.quality, c.stretchBlockMs, c.stretchIntervalMs, c.halfRateStretch);
		v->gain = g;
		m.voices.push_back(std::move(v));
	};
	addVoice(semis, 1.0f, long(seed));
	for (auto &ev : r1.extra) if (ev.gain > 0) addVoice(semis + ev.semis, ev.gain, long(seed) + 17);
	m.stretchLen = m.voices[0]->outLen;

	m.chains.resize(stacked ? 2 : 1);
	m.chains[0].init(r1, m.sr, seed * 3 + 1);
	float tail = tailSeconds(r1);
	if (stacked) { m.chains[1].init(r2, m.sr, seed * 5 + 2); tail += tailSeconds(r2); }
	m.total = m.stretchLen + size_t(tail * m.sr);
	m.fadeLen = size_t(0.03f * m.sr);

	if (c.ambience != Ambience::None && c.ambience != Ambience::Count && c.ambienceLevel > 0) {
		m.hasAmb = true;
		m.amb.init(c.ambience, m.sr, seed * 7 + 3, std::min(c.ambienceLevel, 1.0f));
	}
	m.threads = c.threads;
	m.outGain = std::pow(10.0f, std::min(std::max(c.volumeDb, -24.0f), 12.0f) / 20);
	m.limRelease = std::exp(-1.0f / (0.08f * m.sr));
}

Renderer::~Renderer() = default;
size_t Renderer::totalFrames() const { return impl->total; }
size_t Renderer::position() const { return impl->pos; }

size_t Renderer::render(float *out, size_t maxFrames) {
	Impl &m = *impl;
	size_t n = std::min(maxFrames, m.total - m.pos);
	if (n == 0) return 0;
	// 1. pitch/time voices (only while inside the stretched part; afterwards the effect tail rings out on silence)
	size_t nv = m.pos < m.stretchLen ? std::min(n, m.stretchLen - m.pos) : 0;
	std::fill(out, out + n, 0.0f);
	if (nv > 0) {
		m.scratch.resize(m.voices.size());
		for (auto &s : m.scratch) s.resize(nv);
		std::vector<std::thread> workers;
		for (size_t v = 1; v < m.voices.size(); ++v) {
			if (m.threads) workers.emplace_back([&m, v, nv] { m.voices[v]->render(m.scratch[v].data(), nv); });
			else m.voices[v]->render(m.scratch[v].data(), nv);
		}
		m.voices[0]->render(m.scratch[0].data(), nv);
		for (auto &t : workers) t.join();
		for (size_t v = 0; v < m.voices.size(); ++v)
			for (size_t i = 0; i < nv; ++i) out[i] += m.voices[v]->gain * m.scratch[v][i];
	}
	// 2. sound chains, ambience, volume, limiter, edge fades
	for (size_t i = 0; i < n; ++i) {
		float x = out[i] * m.preGain;
		for (auto &ch : m.chains) x = ch(x);
		size_t p = m.pos + i;
		if (m.hasAmb) {
			float a = m.amb.next();
			float fi = std::min(1.0f, float(p) / (0.5f * m.sr)), fo = std::min(1.0f, float(m.total - p) / (0.5f * m.sr));
			x += a * fi * fo;
		}
		x *= m.outGain;
		float ax = std::fabs(x);
		m.limEnv = ax > m.limEnv ? ax : m.limEnv * m.limRelease + ax * (1 - m.limRelease);
		if (m.limEnv > m.ceiling) x *= m.ceiling / m.limEnv;
		if (p < m.fadeLen) x *= float(p) / float(m.fadeLen);
		if (m.total - p <= m.fadeLen) x *= float(m.total - p - 1) / float(m.fadeLen);
		out[i] = x;
	}
	m.pos += n;
	return n;
}

std::vector<float> renderAll(const float *input, size_t frames, int sampleRate, Effect effect, const Controls &c, size_t chunk) {
	Renderer r(input, frames, sampleRate, effect, c);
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
