-- Only these local IDs can select a binding. Feed labels and URLs are ignored.
local rooms = {
    {id="living_room", label="Living room", left=49},
    {id="kitchen", label="Kitchen", left=153}
}

local function readings(lights)
    local values = {}
    if type(lights) == "table" then
        for _, light in ipairs(lights) do
            if type(light) == "table" and type(light.id) == "string" then
                local known = values[light.id] == nil and light.available == true
                    and type(light.on) == "boolean"
                values[light.id] = known and (light.on and "On" or "Off") or "Unavailable"
            end
        end
    end
    return values
end

return {
    name = "House Control", size = {2, 2}, refresh = 60,
    render = function(ctx)
        local status = ctx.status.feeds or {}
        local house = status.house ~= nil or ctx.feeds.house ~= nil
        local key = house and "house" or "demo"
        local meta = status[key]
        local preview = not house and not meta and ctx.feeds.demo == nil
        local data = preview and ctx.data or ctx.feeds[key]
        if type(data) ~= "table" or data.source ~= (house and "homeassistant" or "synthetic") then
            return ui.card {ui.text("House Control"), ui.text("Status unavailable")}
        end

        local now, stamp = ctx.time.unix, data.updatedAtMs
        local fresh = type(meta) == "table" and meta.stale == false and type(now) == "number"
            and type(meta.updated) == "number" and meta.updated >= now - 180 and meta.updated <= now + 30
            and type(stamp) == "number" and stamp >= (now - 180) * 1000 and stamp <= (now + 30) * 1000
        local values = readings(data.lights)
        local snapshot = {stamp=stamp}
        local previous = ctx.state
        for _, room in ipairs(rooms) do
            local id = room.id
            snapshot[id] = values[id] or "Unavailable"
            if fresh and not house and previous.stamp and (stamp < previous.stamp
                or (stamp == previous.stamp and previous[id] ~= snapshot[id])) then
                fresh = false
            end
        end

        local title = house and "House · Read only" or "House Control · Demo"
        if preview then title = "Demo · Preview"
        elseif not fresh then title = title .. " · Stale" end
        local card = {}
        local layers
        if house or preview then
            layers = {ui.row {gap=18, ui.image("plan", {width=208, height=72}),
                ui.text(title, {size=22, offset=21})}}
        else
            -- The demo image already includes the lighting for both rooms.
            local image = (ctx.status.images or {}).plan
            if fresh and image and not image.stale then
                card[1] = ui.row {gap=18, ui.image("plan", {width=144, height=86}),
                    ui.text(title, {size=22, offset=28})}
            else
                card[1] = ui.row {ui.text(title, {size=22})}
            end
        end
        if fresh and not house then card.state = snapshot end
        for index, room in ipairs(rooms) do
            local value = snapshot[room.id]
            if not fresh and not preview then value = "Unknown" end
            local action
            if value == "On" or value == "Off" then
                if layers then
                    layers[#layers+1] = ui.row {left=room.left,
                        ui.text("●", {size=20, offset=23, color=value == "On" and "#ffd45a" or "#8493aa"})}
                end
                if fresh and not house then
                    action = "demo_" .. room.id .. (value == "On" and "_off" or "_on")
                end
            end
            card[index+1] = ui.item(room.label .. " · " .. value, {id=room.id, action=action})
        end
        if layers then card[1] = ui.stack(layers) end
        return ui.card(card)
    end
}
