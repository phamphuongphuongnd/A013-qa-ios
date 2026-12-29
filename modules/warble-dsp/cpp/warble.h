// Warblebox DSP core — portable C++17, no platform dependencies (Android JNI + iOS Swift both call engine.h on top).
// Mono PCM in, mono float PCM out, rendered in chunks so a player can start on the first chunk.
// Pitch/time: Signalsmith Stretch (MIT, third_party/). Everything else is written here.
// Origin: spike/dsp/core (S1, REPORT-dsp.md); this copy adds a streaming input (no whole-song float copy),
// loudness normalisation, a look-ahead limiter and the app's VoiceSettings (2 layers × 4 sliders + background).
#pragma once
#include <cstddef>
#include <cstdint>
#include <memory>
#include <vector>

namespace warble {

// The 25 effects of the product list (product.md §9.6 order; ids = src/engine/types.ts EFFECT_IDS).
enum class Effect : int {
	// Character
	Chipmunk = 0, Giant, Monster, Kid, HigherVoice, DeeperVoice, Zombie,
	// Machine
	Robot, Alien, Cyborg, Bit8,
	// Places
	Cave, Cathedral, Stadium, Bathroom, CanyonEcho,
	// Devices
	OldPhone, WalkieTalkie, Megaphone, Gramophone,
	// Weird
	Underwater, Reverse, Ghost, Choir, Wobble,
	None, // pass-through (still normalised + limited)
	Count
};
constexpr int kEffectCount = int(Effect::None);

enum class Ambience : int { None = 0, Rain, Wind, Ocean, Space, Fan, RadioStatic, Count };

const char *effectName(Effect e);        // stable id, e.g. "chipmunk", "old_phone"
Effect effectFromName(const char *name); // Effect::Count if unknown
const char *ambienceName(Ambience a);
Ambience ambienceFromName(const char *name); // Ambience::Count if unknown

// Random-access mono input. read() gets frames [at, at + n), at + n <= frames(), as float in [-1, 1).
class Source {
public:
	virtual ~Source() = default;
	virtual size_t frames() const = 0;
	virtual void read(size_t at, size_t n, float *dst) const = 0;
};

class FloatSource : public Source {
public:
	FloatSource(const float *p, size_t n) : p_(p), n_(n) {}
	size_t frames() const override { return n_; }
	void read(size_t at, size_t n, float *dst) const override;
private:
	const float *p_;
	size_t n_;
};

// Interleaved 16-bit PCM (e.g. a memory-mapped WAV); several channels are averaged.
class Int16Source : public Source {
public:
	Int16Source(const int16_t *p, size_t frames, int channels = 1) : p_(p), n_(frames), ch_(channels < 1 ? 1 : channels) {}
	size_t frames() const override { return n_; }
	void read(size_t at, size_t n, float *dst) const override;
private:
	const int16_t *p_;
	size_t n_;
	int ch_;
};

// One layer = one voice + its four sliders (src/engine/types.ts EffectParams).
struct Layer {
	Effect effect = Effect::None;
	float pitch = 0;   // semitones added to the voice's own pitch, -12..+12
	float speed = 1;   // multiplied with the voice's own speed, 0.5..2 (2 = twice as fast)
	float echo = -1;   // 0..1; the voice's default is defaultEcho(effect); < 0 = default
	float volume = 1;  // linear gain 0..2 (the limiter keeps it from clipping)
};

struct Settings {
	int layerCount = 0; // 0 = the original
	Layer layers[2];
	Ambience ambience = Ambience::None;
	float ambienceLevel = 0.2f; // 0..1 (1 ≈ as loud as the voice, 0.2 ≈ 14 dB under it)
	// tuning (tests / measurements only)
	int quality = 0;             // stretch preset: 0 = cheaper (100/40 ms), 1 = library default (120/30 ms)
	bool halfRateStretch = true; // pitch/time at sr/2 when sr >= 32 kHz (halves the Signalsmith cost)
	bool threads = false;        // extra pitch voices (choir) on their own threads (slower on the A13 in the spike)
	bool normalize = true;       // loudness normalisation in + out (false: spike behaviour, input peak -6 dBFS, no make-up)
	bool makeup = true;          // per-effect make-up gain (false while calibrating the table)
};

// Echo slider position that gives the voice's own recipe (the slider default in src/domain/effects.ts).
float defaultEcho(Effect e);
// Level change of an effect measured on the test voices (dB, added after the effect to land on the output target).
float makeupDb(Effect e);

// Integrated loudness (ITU-R BS.1770 K-weighting + gating, LUFS) and sample peak of a whole input.
struct Analysis {
	float loudness = -70;
	float peak = 0;
};
// threads <= 0: one per core (max 8). The result does not depend on the thread count used (slices are fixed by length).
Analysis analyze(const Source &in, int sampleRate, int threads = 0);

constexpr float kEffectInputLufs = -26; // level the recipes were tuned at (spike: speech peak-normalised to -6 dBFS)
constexpr float kOutputLufs = -16;      // what a voice comes out at (spoken-word / music-app loudness)
constexpr float kCeiling = 0.891f;      // -1 dBFS: the limiter never lets a sample past this

// Renders settings over a whole input that stays owned by the caller (must outlive the Renderer).
// startFrame (output frames) starts the render part-way (seek / re-render after a slider change): the input is entered at the
// matching point; the result lines up with a full render except for effect state that has not built up yet.
class Renderer {
public:
	Renderer(const Source &in, int sampleRate, const Settings &s, const Analysis &a, size_t startFrame = 0, uint32_t seed = 12345);
	~Renderer();
	Renderer(const Renderer &) = delete;
	Renderer &operator=(const Renderer &) = delete;

	// Length of the full output for inFrames of input (stretched input + effect tail), without building anything.
	static size_t outputFrames(size_t inFrames, int sampleRate, const Settings &s);

	size_t fullFrames() const;  // = outputFrames(in.frames(), …)
	size_t startFrame() const;
	size_t totalFrames() const; // frames this renderer writes (fullFrames - startFrame)
	size_t position() const;    // frames already written (0 … totalFrames)
	// Writes the next frames (up to maxFrames) and returns how many; 0 when finished.
	size_t render(float *out, size_t maxFrames);

private:
	struct Impl;
	std::unique_ptr<Impl> impl;
};

// Convenience: render everything at once.
std::vector<float> renderAll(const Source &in, int sampleRate, const Settings &s, size_t chunk = 8192);

// Self-made background sound (no recordings, no licences), deterministic for a seed; level 1 for listening alone.
std::vector<float> makeAmbience(Ambience a, size_t frames, int sampleRate, uint32_t seed = 777);

} // namespace warble
