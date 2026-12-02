-- broken.luau — deliberately broken: the handler throws inside the engine.
--
--   lined_headless --script scripts/examples/lined/broken.luau --seconds 20
--
-- Expected: the log shows
--   script .../broken.luau (OnGameStart): .../broken.luau:16: attempt to index nil with 'frags'
-- and the match keeps running to its normal end (the engine catches the error,
-- blames the script's own line, and carries on).

local player = Game:GetLocalPlayer()

function OnGameStart()
    print("broken.luau: about to fail on purpose")
    local stats = nil
    player:SetHealth(100)
    print(stats.frags) -- this line is the bug (nil has no field 'frags')
end
