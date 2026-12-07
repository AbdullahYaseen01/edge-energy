import { buildWorld, type World } from "@/mock/world";

let world: World | undefined;

export function getWorld() {
  if (!world) world = buildWorld(20261207);
  return world;
}
