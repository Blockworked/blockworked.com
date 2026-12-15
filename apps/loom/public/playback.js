// Scenes and heavy static components stay in the source document. The VM sends
// the active index and live actor state, never terrain grids on each frame.
export function playbackScenes(project) {
  const scenes = project.scenes.map((scene) => ({ ...scene, plugin_resources: project.plugin_resources }));
  const staticParts = scenes.map((scene) =>
    scene.actors.flatMap((actor, index) => {
      return actor.components
        .filter((c) => ["Terrain", "Animation"].includes(c.component))
        .map((c) => [index, c]);
    }),
  );
  return {
    scenes,
    actors(index, json, environment) {
      const scene = scenes[index];
      const actors = JSON.parse(json);
      if (!scene || !Array.isArray(actors) || actors.length !== scene.actors.length || actors.length > 128)
        throw new Error("Invalid scene frame");
      if (environment) {
        const [post, fog, tracing] = JSON.parse(environment);
        scene.world = { ...scene.world, post, fog };
        if (tracing) scene.world.lighting = { ...scene.world.lighting, ray_tracing: tracing };
      }
      for (const [i, component] of staticParts[index]) actors[i].components.push(component);
      return actors;
    },
  };
}
