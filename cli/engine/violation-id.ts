// 给违规节点盖 data-violation-id（已有则复用），返回随条目输出的 id 列表。
// 节点无法盖属性时返回 undefined：条目不带 id，调用方退回按段号定位。
//
// id 形态与 collect.ts 的 ensureViolationId 保持一致（`violation-<段号>-<序号>-<时间戳>`），
// 但序号带 `d` 前缀：暗色模式阶段先于样式检测运行，同一毫秒内两套序号撞车会产出重复 id。
let seq = 0;

function stampViolationIds(node: any, paragraphIndex: number): string[] | undefined {
  if (!node || typeof node.getAttribute !== 'function' || typeof node.setAttribute !== 'function') return undefined;
  const id = node.getAttribute('data-violation-id') || `violation-${paragraphIndex}-d${seq++}-${Date.now()}`;
  node.setAttribute('data-violation-id', id);
  return [id];
}

export { stampViolationIds };
