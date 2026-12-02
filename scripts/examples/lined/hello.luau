-- hello.luau — the mission's scripting example, running inside the engine.
--
--   lined_headless --script scripts/examples/lined/hello.luau --seconds 30
--   lined --play --script scripts/examples/lined/hello.luau
--
-- Everything here is a real binding: GetLocalPlayer returns a handle over the
-- live C++ Player, print writes into the engine log, and OnGameStart is called by
-- the match when its countdown reaches zero.

local player = Game:GetLocalPlayer()

function OnGameStart()
    print("Game started!")
    print("map:", Game:GetMapName(), "| mode:", Game:GetMode(), "| frag limit:", Game:GetFragLimit())
    local pos = player:GetPosition()
    print("local player:", player, "| health:", player:GetHealth(), "| at", pos.x, pos.y, pos.z)
    print("weapon:", player:GetWeapon())
    player:SetWeapon("rail") -- the only shipping weapon; unsupported names raise a script error
end

-- The same events are also reachable with Game:Connect, which is how a script
-- subscribes to more than one handler (or to Tick).
Game:Connect("Frag", function(event)
    print(string.format("frag: %s -> %s%s", event.killerName, event.victimName,
                        event.headshot and " (headshot)" or ""))
end)

Game:Connect("Respawn", function(event)
    print(string.format("respawn: %s (#%d)%s", event.name, event.id, event.isLocal and " [local]" or ""))
end)

Game:Connect("MatchEnd", function(event)
    print("match over — winner:", event.winner)
end)
