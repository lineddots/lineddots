-- broken-syntax.luau — deliberately unparseable, to show load-time reporting.
--
--   lined_headless --script scripts/examples/lined/broken-syntax.luau --seconds 20
--
-- Expected: `script ... failed to load: ...broken-syntax.luau:8: 'end' expected`
-- and the app keeps running (with the built-in operator).

function OnGameStart()
    print("this function never closes"
