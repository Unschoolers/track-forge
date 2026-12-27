export { prepareLayeredRigArtwork, rigArtworkSha256 } from '@/presentation/racerMotion/layeredRigAssets'

/** Compare canonical archives without allocating additional copies. */
export function sameRigArchive(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}
