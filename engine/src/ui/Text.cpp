#include <soundor/ui/Text.h>

#include <algorithm>
#include <array>
#include <cmath>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::ui
{
    namespace
    {
        bool isContinuation(char c) noexcept
        {
            return (static_cast<unsigned char>(c) & 0xC0) == 0x80;
        }

        // The code point at `i`, which moves past it.
        char32_t nextCodePoint(std::string_view text, std::size_t& i) noexcept
        {
            const auto lead = static_cast<unsigned char>(text[i++]);
            char32_t out = lead < 0x80 ? lead : lead < 0xE0 ? lead & 0x1F : lead < 0xF0 ? lead & 0x0F : lead & 0x07;
            while (i < text.size() && isContinuation(text[i]))
                out = (out << 6) | (static_cast<unsigned char>(text[i++]) & 0x3F);
            return out;
        }

        // Whether `c` belongs to the character before it: combining marks of
        // the common scripts, joiners, variation selectors, emoji modifiers
        // and tags. Not all of Unicode's (UAX #29), whose tables are ICU's.
        bool extendsCharacter(char32_t c) noexcept
        {
            struct Range
            {
                char32_t first;
                char32_t last;
            };
            static constexpr std::array<Range, 24> ranges { {
                { 0x0300, 0x036F }, { 0x0483, 0x0489 }, { 0x0591, 0x05BD },   { 0x05BF, 0x05BF },   { 0x05C1, 0x05C2 },
                { 0x05C4, 0x05C5 }, { 0x05C7, 0x05C7 }, { 0x0610, 0x061A },   { 0x064B, 0x065F },   { 0x0670, 0x0670 },
                { 0x0900, 0x0903 }, { 0x093A, 0x093C }, { 0x093E, 0x094F },   { 0x0E31, 0x0E31 },   { 0x0E34, 0x0E3A },
                { 0x0E47, 0x0E4E }, { 0x1AB0, 0x1AFF }, { 0x1DC0, 0x1DFF },   { 0x200D, 0x200D },   { 0x20D0, 0x20FF },
                { 0xFE00, 0xFE0F }, { 0xFE20, 0xFE2F }, { 0x1F3FB, 0x1F3FF }, { 0xE0020, 0xE01EF },
            } };
            return std::any_of(ranges.begin(), ranges.end(),
                               [c](const Range& range) { return c >= range.first && c <= range.last; });
        }

        // Where text[begin, end) can be cut without splitting what is read as
        // one character: `begin`, then the end of each.
        std::vector<std::size_t> characterEnds(std::string_view text, std::size_t begin, std::size_t end)
        {
            constexpr char32_t joiner = 0x200D;
            const auto isFlagHalf = [](char32_t c) { return c >= 0x1F1E6 && c <= 0x1F1FF; };
            std::vector<std::size_t> out { begin };
            char32_t previous = 0;
            bool halfFlag = false;
            text = text.substr(0, end);
            for (std::size_t i = begin; i < end;)
            {
                const char32_t c = nextCodePoint(text, i);
                const bool secondHalf = halfFlag && isFlagHalf(c);
                if (out.size() > 1 && (extendsCharacter(c) || previous == joiner || secondHalf))
                    out.back() = i;
                else
                    out.push_back(i);
                halfFlag = isFlagHalf(c) && ! secondHalf;
                previous = c;
            }
            return out;
        }

        // Approximates a proportional font: every character 0.55 em wide.
        class ApproximateTextEngine final : public TextEngine
        {
        public:
            float advance(std::string_view text, const TextStyle& style) override
            {
                const auto characters = static_cast<float>(
                    std::count_if(text.begin(), text.end(), [](char c) { return ! isContinuation(c); }));
                return characters * (style.fontSize * 0.55f + style.letterSpacing);
            }

            Metrics metrics(const TextStyle& style) override
            {
                return { style.fontSize * 0.8f, style.fontSize * 0.2f };
            }
        };
    } // namespace

    TextLayout TextEngine::layout(std::string_view text, const TextStyle& style, float maxWidth)
    {
        const Metrics font = metrics(style);
        // CSS's "normal" line height, or the one asked for.
        const float lineHeight = style.lineHeight > 0 ? style.lineHeight : style.fontSize * 1.2f;
        const float baseline = (lineHeight - (font.ascent + font.descent)) / 2 + font.ascent;
        const auto limit =
            style.numberOfLines > 0 ? static_cast<std::size_t>(style.numberOfLines) : static_cast<std::size_t>(-1);

        const bool ellipsized = style.numberOfLines > 0 && style.ellipsizeMode == EllipsizeMode::Tail;

        TextLayout out;
        // The line [begin, end). `more`: text follows it; if no line is left
        // for that, the line is cut from [begin, reach), which goes on into it.
        const auto emit = [&](std::size_t begin, std::size_t end, std::size_t reach, bool more)
        {
            if (out.lines.size() >= limit)
                return;
            const float top = static_cast<float>(out.lines.size()) * lineHeight;
            TextLine line {
                begin, end, advance(text.substr(begin, end - begin), style), top, lineHeight, top + baseline
            };
            const bool leftOut = more && out.lines.size() + 1 == limit;
            if (ellipsized && (leftOut || line.width > maxWidth))
            {
                const Cut kept = cut(text, begin, leftOut ? reach : end, style, maxWidth);
                line.end = kept.end;
                line.width = kept.width;
                line.ellipsis = true;
            }
            out.lines.push_back(line);
            out.size.width = std::max(out.size.width, line.width);
        };

        std::size_t paragraph = 0;
        for (;;)
        {
            const std::size_t paragraphEnd = std::min(text.find('\n', paragraph), text.size());
            // Greedy word wrap: the longest run of whole words that fits; a
            // word wider than the line gets a line of its own.
            std::size_t lineBegin = paragraph;
            std::size_t lineEnd = paragraph;
            std::size_t position = paragraph;
            while (position < paragraphEnd)
            {
                const std::size_t wordEnd = std::min(text.find(' ', position), paragraphEnd);
                const bool fits =
                    std::isinf(maxWidth) || advance(text.substr(lineBegin, wordEnd - lineBegin), style) <= maxWidth;
                if (fits || lineEnd == lineBegin)
                    lineEnd = wordEnd;
                else
                {
                    emit(lineBegin, lineEnd, wordEnd, true);
                    lineBegin = position;
                    lineEnd = wordEnd;
                }
                position = wordEnd;
                while (position < paragraphEnd && text[position] == ' ')
                    ++position;
                // Leading spaces stay with the first word of a line.
                if (lineEnd == lineBegin)
                    lineEnd = position;
            }
            // Blank lines after it are not missed.
            emit(lineBegin, lineEnd, lineEnd, text.find_first_not_of(" \n", paragraphEnd) != std::string_view::npos);
            if (paragraphEnd == text.size())
                break;
            paragraph = paragraphEnd + 1;
        }
        out.size.height = static_cast<float>(out.lines.size()) * lineHeight;
        return out;
    }

    TextEngine::Cut TextEngine::cut(std::string_view text, std::size_t begin, std::size_t end, const TextStyle& style,
                                    float maxWidth)
    {
        std::string shown;
        const auto cutAt = [&](std::size_t at) -> Cut
        {
            // No space before the ellipsis.
            while (at > begin && text[at - 1] == ' ')
                --at;
            shown.assign(text.substr(begin, at - begin));
            shown += ellipsis;
            return { at, advance(shown, style) };
        };
        if (const Cut whole = cutAt(end); whole.width <= maxWidth)
            return whole;
        const std::vector<std::size_t> ends = characterEnds(text, begin, end);
        // The ellipsis alone is shown even where it does not fit.
        Cut best = cutAt(begin);
        std::size_t fits = 0;
        std::size_t tooWide = ends.size() - 1;
        while (tooWide > fits + 1)
        {
            const std::size_t middle = fits + (tooWide - fits) / 2;
            if (const Cut candidate = cutAt(ends[middle]); candidate.width <= maxWidth)
            {
                best = candidate;
                fits = middle;
            }
            else
                tooWide = middle;
        }
        return best;
    }

    std::optional<std::string> TextEngine::addFont(std::string_view, std::string_view, int, FontStyle)
    {
        return std::nullopt;
    }

    std::shared_ptr<TextEngine> approximateTextEngine()
    {
        return std::make_shared<ApproximateTextEngine>();
    }

    std::size_t offsetAt(TextEngine& engine, std::string_view text, const TextLine& line, const TextStyle& style,
                         float x)
    {
        std::size_t best = line.begin;
        float bestDistance = std::abs(x);
        for (std::size_t i = line.begin + 1; i <= line.end; ++i)
        {
            if (i < text.size() && isContinuation(text[i]))
                continue;
            const float distance = std::abs(x - engine.advance(text.substr(line.begin, i - line.begin), style));
            if (distance < bestDistance)
            {
                best = i;
                bestDistance = distance;
            }
        }
        return best;
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::ui
