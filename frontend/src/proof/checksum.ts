// 轻量、同步、稳定的内容指纹（FNV-1a 32 位）。
// 迁移、领取纸单和印务窗口都靠它判断「正文是否同一份」，不依赖异步 API。
export function checksum(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}
