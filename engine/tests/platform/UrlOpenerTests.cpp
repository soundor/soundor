// systemUrlOpener(): what it refuses before the system is asked. What the
// system then does (a browser opening) is not tested here.

#include <soundor/platform/Platform.h>

#include <doctest/doctest.h>

#include <optional>
#include <string>
#include <vector>

using namespace soundor;

TEST_CASE("systemUrlOpener refuses every scheme but http:, https: and mailto:, without the system")
{
    auto opener = platform::systemUrlOpener();
    std::vector<std::string> errors;
    for (const char* url : { "file:///etc/passwd", "javascript:alert(1)", "ftp://example.com/", "steam://run/1", "" })
        opener->open(url, [&errors](const std::optional<std::string>& error)
                     { errors.push_back(error.value_or("opened")); });
    // At once, on this thread.
    CHECK(errors == std::vector<std::string>(5, "only http:, https: and mailto: URLs can be opened"));
}
