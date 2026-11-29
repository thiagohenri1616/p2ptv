/**
 * Tipos/estado de cliente para o player P2P (client-safe).
 */

export interface P2pStats {
  peers: number
  p2p: number
  http: number
  upload: number
  p2pSpeed: number
  httpSpeed: number
  uploadSpeed: number
}
