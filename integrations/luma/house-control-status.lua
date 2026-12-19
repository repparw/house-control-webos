-- Luma Widget SDK v1; read-only House Control status.
local function count(value)
    return type(value) == "number" and value >= 0
        and value <= 65535 and value == math.floor(value)
end

return {
    name = "House Control",
    size = {2, 1},
    refresh = 60,
    render = function(ctx)
        local data = ctx.data
        if type(data) ~= "table" or data.source ~= "homeassistant"
            or not count(data.lightsOn) or not count(data.lightsTotal)
            or data.lightsOn > data.lightsTotal then
            return ui.card {
                ui.text("House Control"),
                ui.text("Status unavailable", {style = "caption"})
            }
        end

        local stamp = data.updatedAtMs
        local now = type(ctx.time) == "table" and ctx.time.unix
        local caption = "Lights on"
        if type(stamp) ~= "number" or stamp <= 0 or type(now) ~= "number" then
            caption = "Freshness unknown"
        elseif math.floor(stamp / 1000) < now - 180 then
            caption = "Stale · lights on"
        elseif math.floor(stamp / 1000) > now + 30 then
            caption = "Check feed clock"
        end

        return ui.card {
            ui.text("House Control"),
            ui.number(string.format("%d / %d", data.lightsOn, data.lightsTotal)),
            ui.text(caption, {style = "caption"})
        }
    end
}
