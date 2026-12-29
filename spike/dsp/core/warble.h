// Warblebox DSP core (spike) — portable C++17, no platform dependencies.
// Mono float PCM in, mono float PCM out, rendered in chunks so a player can start on the first chunk.
// Pitch/time: Signalsmith Stretch (MIT, third_party/). Everything else is written here.
#pragma once
#include <cstddef>
#include <cstdint>
#include <memory>
#include <vector>

namespace warble {

// The 25 effects of the product list (coordinator 2026-12-28, after the competitor review).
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

const char *effectName(Effect e);       // stable id, e.g. "chipmunk", "old_phone"
Effect effectFromName(const char *name); // Effect::Count if unknown
const char *ambienceName(Ambience a);
Ambience ambienceFromName(const char *name);

// The four sliders shown under every effect + optional stacking / background.
struct Controls {
	float pitchSemis = 0;   // added to the effect's own pitch, -12..+12
	float speed = 1;        // multiplied with the effect's own speed, 0.5..2 (2 = twice as fast)
	float reverb = -1;      // 0..1 wet amount; < 0 keeps the effect default
	float volumeDb = 0;     // -12..+12 make-up gain before the limiter (never clips: limiter at -1 dBFS)
	Effect second = Effect::None; // stack a second effect (its sound chain runs after the first)
	Ambience ambience = Ambience::None;
	float ambienceLevel = 0.3f;   // 0..1 (1 ≈ as loud as the voice, 0.3 ≈ 10 dB under it)
	int quality = 0;              // stretch preset: 0 = cheaper (100/40 ms), 1 = default (120/30 ms)
	float stretchBlockMs = 0, stretchIntervalMs = 0; // spike tuning: override the preset when > 0
	bool threads = false;         // extra pitch voices (choir) on their own threads (slower on the A13 in the spike)
	bool halfRateStretch = true;  // pitch/time at sr/2 when sr ≥ 32 kHz (halves the Signalsmith cost)
};

// Renders one effect over a whole input that stays owned by the caller (must outlive the Renderer).
class Renderer {
public:
	Renderer(const float *input, size_t frames, int sampleRate, Effect effect, const Controls &controls = {},
	         uint32_t seed = 12345);
	~Renderer();
	Renderer(const Renderer &) = delete;
	Renderer &operator=(const Renderer &) = delete;

	size_t totalFrames() const; // exact length of the output (stretched input + effect tail)
	size_t position() const;    // frames already rendered
	// Writes the next frames (up to maxFrames) and returns how many; 0 when finished.
	size_t render(float *out, size_t maxFrames);

private:
	struct Impl;
	std::unique_ptr<Impl> impl;
};

// Convenience: render everything at once.
std::vector<float> renderAll(const float *input, size_t frames, int sampleRate, Effect effect,
                             const Controls &controls = {}, size_t chunk = 8192);

// Self-made background sound (no recordings, no licences), deterministic for a seed.
std::vector<float> makeAmbience(Ambience a, size_t frames, int sampleRate, uint32_t seed = 777);

} // namespace warble
