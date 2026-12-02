-- aimbot.luau — a script-driven match.
--
--   lined_headless --script scripts/examples/lined/aimbot.luau --seconds 90
--
-- The script subscribes to Tick, which hands it the local player: the headless
-- operator steps aside, and every frag in the run comes from these calls into the
-- engine's own fire/aim/movement code. Run the same command without --script
-- and compare the log.

local player = Game:GetLocalPlayer()
local tick = 0

-- Gameplay configuration through the API: a short match, tougher local player.
Game:SetFragLimit(10)

Game:Connect("GameStart", function()
    print("aimbot online — frag limit", Game:GetFragLimit(), "on", Game:GetMapName())
    player:SetMaxHealth(100)
    player:SetHealth(100)
end)

Game:Connect("Respawn", function(event)
    if player:IsAlive() then
        player:SetHealth(player:GetMaxHealth())
    end
    print("respawned;", event.name)
end)

Game:Connect("Tick", function(dt)
    tick += 1
    if not player:IsAlive() then
        return
    end

    local enemy = Game:FindNearestEnemy(player)
    if enemy then
        local target = enemy:GetPosition()
        target.y += 1.1 -- chest height of the 1.8 m hitbox
        player:LookAt(target)
        player:Fire()
    end

    -- Strafe: hold a lateral velocity and let the engine's physics carry it.
    local side = (tick // 24) % 2 == 0 and 1.0 or -1.0
    local pos = player:GetPosition()
    local yaw = player:GetYaw()
    player:SetVelocity(math.sin(yaw) * 5.0 * side, 0.0, math.cos(yaw) * 5.0 * side)

    if tick % 96 == 0 then
        print(string.format("t=%5.1fs  frags %d  health %.0f  pos %.1f %.1f %.1f", Game:GetTime(),
                            player:GetFrags(), player:GetHealth(), pos.x, pos.y, pos.z))
    end
end)

Game:Connect("MatchEnd", function(event)
    print("match over — winner:", event.winner, "| local frags:", player:GetFrags())
end)
