#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <numbers>

namespace soundor::vst3host
{
    enum class AudioInput
    {
        piano,
        guitar,
        oscillator,
        sine,
        whiteNoise,
        sweep,
        impulse,
        drums,
        file,
        microphone,
        none,
    };

    struct InputChoice
    {
        AudioInput input;
        const char* name;
        const char* label;
    };

    inline constexpr InputChoice audioInputs[] {
        { AudioInput::piano, "piano", "Piano" },      { AudioInput::guitar, "guitar", "Guitar" },
        { AudioInput::sine, "sine", "Sine 1 kHz" },   { AudioInput::whiteNoise, "whiteNoise", "White noise" },
        { AudioInput::sweep, "sweep", "Sine sweep" }, { AudioInput::impulse, "impulse", "Impulse" },
        { AudioInput::drums, "drums", "Drum loop" },  { AudioInput::oscillator, "oscillator", "Triangle 220 Hz" },
        { AudioInput::file, "file", "Audio file…" },  { AudioInput::microphone, "microphone", "Microphone" },
        { AudioInput::none, "none", "No input" },
    };

    // State belongs to the audio stream. Selecting a source starts a repeatable sequence.
    class SignalGenerator
    {
    public:
        float next(AudioInput input, double rate, double tempo)
        {
            switch (input)
            {
                case AudioInput::piano:
                case AudioInput::guitar:
                    return instrument(input == AudioInput::guitar, rate, tempo);
                case AudioInput::oscillator:
                {
                    const double value = 4 * std::abs(phase_ - std::floor(phase_ + 0.5)) - 1;
                    advance(220 / rate);
                    return static_cast<float>(value) * 0.3F;
                }
                case AudioInput::sine:
                    return sine(std::min(1000.0, rate * 0.45) / rate) * 0.3F;
                case AudioInput::whiteNoise:
                    return noise() * 0.2F;
                case AudioInput::sweep:
                {
                    // Five logarithmic seconds with 10 ms fades at the wrap.
                    const double end = std::min(20000.0, rate * 0.45);
                    const double frequency = 20 * std::pow(end / 20, elapsed_ / 5);
                    const double fade = std::min({ 1.0, elapsed_ * 100, (5 - elapsed_) * 100 });
                    const float sample = sine(frequency / rate) * static_cast<float>(0.25 * fade);
                    elapsed_ += 1 / rate;
                    if (elapsed_ >= 5)
                        elapsed_ = phase_ = 0;
                    return sample;
                }
                case AudioInput::impulse:
                {
                    const float sample = frame_ == 0 ? 0.5F : 0;
                    if (++frame_ >= static_cast<uint32_t>(std::round(rate)))
                        frame_ = 0;
                    return sample;
                }
                case AudioInput::drums:
                    return drums(rate, tempo);
                default:
                    return 0;
            }
        }

    private:
        static constexpr double tau = 2 * std::numbers::pi;
        double phase_ = 0;
        double elapsed_ = 0;
        uint32_t frame_ = 0;
        uint32_t seed_ = 1;
        double beat_ = 0;
        double previousNoise_ = 0;

        // Each partial is a damped sinusoid. Compute its recurrence only on
        // note attack, so sustained voices need no per-sample trigonometry.
        struct Partial
        {
            double current = 0, previous = 0, a = 0, b = 0;
        };
        struct Voice
        {
            std::array<Partial, 9> partials {};
            double attack = 0;
            double age = 8;
            void trigger(int note, bool guitar, double rate, double level)
            {
                static constexpr double hammer[] = { 1, 0.54, 0.27, 0.12, 0.08, 0.035, 0.02, 0.01, 0.28 };
                const double pitch = 440 * std::exp2((note - 69) / 12.0);
                age = note == 0 ? 8 : 0;
                attack = 0;
                for (size_t i = 0; i < partials.size(); ++i)
                {
                    // Piano strings stretch the upper partials and beat against a
                    // second, slightly sharp unison. Plucks have a pick-position notch.
                    const double h = static_cast<double>(i + 1);
                    const double ratio = guitar ? h : (i == 8 ? 1.002 : h * std::sqrt(1 + 0.00032 * h * h));
                    const double weight = guitar ? std::sin(0.61 * h) / (0.573 * h) : hammer[i];
                    const double angle = tau * pitch * ratio / rate;
                    const double decay = std::exp(-(guitar ? 2.8 + 0.32 * h * h : 1.25 + 0.42 * ratio) / rate);
                    const double amplitude = angle < tau * 0.45 ? level * weight : 0;
                    partials[i] = { 0, -amplitude * std::sin(angle) / decay, 2 * decay * std::cos(angle),
                                    decay * decay };
                }
            }

            double tick(double step, double rise)
            {
                if (age >= 8)
                    return 0;
                double sum = 0;
                for (auto& p : partials)
                {
                    const double next = p.a * p.current - p.b * p.previous;
                    p.previous = p.current;
                    p.current = next;
                    sum += next;
                }
                attack = std::min(1.0, attack + rise);
                age += step;
                return sum * attack * std::clamp(8 - age, 0.0, 1.0);
            }
        };
        std::array<Voice, 10> voices_ {};
        size_t stepIndex_ = 0;
        double stepPhase_ = 1;

        float instrument(bool guitar, double rate, double tempo)
        {
            // Four bars of eighth notes. Piano adds a second voice on beats one and three.
            static constexpr int keys[] = { 45, 0, 64, 71, 60, 0, 69, 64, 41, 0, 60, 67, 57, 64, 0,  60,
                                            48, 0, 67, 74, 64, 0, 71, 67, 43, 0, 62, 69, 59, 67, 62, 0 };
            static constexpr int strings[] = { 45, 52, 60, 64, 57, 67, 64, 60, 41, 48, 57, 60, 53, 64, 60, 57,
                                               48, 55, 64, 67, 60, 62, 67, 64, 43, 50, 59, 62, 55, 64, 62, 59 };
            static constexpr int harmony[] = { 60, 64, 57, 60, 64, 67, 59, 62 };
            if (stepPhase_ >= 1)
            {
                stepPhase_ -= 1;
                const auto i = stepIndex_;
                const double accent = i % 4 == 0 ? 1 : (i % 2 == 0 ? 0.82 : 0.68);
                voices_[i % 8].trigger(guitar ? strings[i] : keys[i], guitar, rate, accent * (guitar ? 0.145 : 0.115));
                if (! guitar && i % 4 == 0)
                    voices_[8 + i / 4 % 2].trigger(harmony[i / 4], false, rate, 0.071);
                stepIndex_ = (i + 1) % 32;
            }
            const double step = tempo / (30 * rate);
            stepPhase_ += step;
            double sum = 0;
            for (auto& voice : voices_)
                sum += voice.tick(step, (guitar ? 1100 : 240) / rate);
            return static_cast<float>(std::clamp(sum, -0.95, 0.95));
        }

        void advance(double cycles)
        {
            phase_ += cycles;
            phase_ -= std::floor(phase_);
        }

        float sine(double cycles)
        {
            const auto sample = static_cast<float>(std::sin(tau * phase_));
            advance(cycles);
            return sample;
        }

        float noise()
        {
            seed_ ^= seed_ << 13;
            seed_ ^= seed_ >> 17;
            seed_ ^= seed_ << 5;
            return static_cast<float>(seed_ >> 8) / 8388608.0F - 1;
        }

        float drums(double rate, double tempo)
        {
            // Alternating kick and snare, with a brighter hat on the offbeat.
            const double t = elapsed_;
            const double white = noise();
            const double hat = (white - previousNoise_) * 0.06;
            previousNoise_ = white;
            const double body =
                beat_ < 1 ? 0.42 * std::sin(tau * (52 * t + 2.5 * (1 - std::exp(-45 * t)))) * std::exp(-14 * t)
                          : (0.25 * white + 0.15 * std::sin(tau * 180 * t)) * std::exp(-20 * t);
            const double offbeat = 30 / tempo;
            const double sample = body + hat * (t < offbeat ? std::exp(-100 * t) : 1.5 * std::exp(-70 * (t - offbeat)));
            elapsed_ += 1 / rate;
            const double nextBeat = beat_ + tempo / (60 * rate);
            if (std::floor(nextBeat) != std::floor(beat_))
                elapsed_ = 0;
            beat_ = nextBeat >= 2 ? nextBeat - 2 : nextBeat;
            return static_cast<float>(sample);
        }
    };
} // namespace soundor::vst3host
