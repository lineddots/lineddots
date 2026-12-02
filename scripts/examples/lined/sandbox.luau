-- sandbox.luau — proves what a script cannot reach.
--
--   lined_headless --script scripts/examples/lined/sandbox.luau --seconds 20
--
-- Luau's VM ships no filesystem, process or network bindings, and the runtime
-- only opens pure-computation libraries (base, table, string, math, coroutine,
-- utf8, bit32, buffer). There is no require/loadfile/dofile either, so the only
-- door out of the script is the `Game` API.

local function probe(name, fn)
    local ok, err = pcall(fn)
    print(string.format("%-10s %s", name, ok and "REACHABLE — sandbox broken!" or err))
end

probe("io", function() return io.open("/etc/passwd") end)
probe("os", function() return os.execute("id") end)
probe("require", function() return require("socket") end)
probe("dofile", function() return dofile("/etc/passwd") end)
probe("debug", function() return debug.traceback() end)

print("Game API:", tostring(Game))
print("local player:", Game:GetLocalPlayer())
