// The hooks a plugin's hooks.json declares, as the release script compares them between two versions:
// each script, with its mode argument, per event. A hook added under an event that already had hooks
// is a new capability too, which the event names alone would not show.

/** `"<event> <script> [mode]"` for every hook of a hooks.json text, each once; [] when it does not parse. */
export function hookCommands(json) {
  try {
    return [...new Set(Object.entries(JSON.parse(json).hooks ?? {}).flatMap(([event, groups]) =>
      groups.flatMap((g) => (g.hooks ?? []).map((h) =>
        `${event} ${String(h.command ?? "").replace(/^.*[/\\]scripts[/\\]/, "").replace(/"/g, "")}`))))];
  } catch {
    return [];
  }
}
