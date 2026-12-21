import { GAME_NAME } from '../gameBrand.js'

export const COMMUNITY_POLICY_VERSION = '2026-12-03'
export const COMMUNITY_POLICY = `Publish only tracks, names and ghosts you have the right to share. Harassment, hate, sexually explicit material, threats, personal information and spam are not allowed. Players can report content and block creators. ${GAME_NAME} may remove public content or suspend publishing access.`
export const COMMUNITY_REPORT_REASONS = [
  ['harassment', 'Harassment, hate or threats'],
  ['sexual', 'Sexually explicit content'],
  ['privacy', 'Personal information'],
  ['spam', 'Spam or impersonation'],
  ['rights', 'Copyright or ownership'],
  ['other', 'Other rule violation'],
] as const
export type CommunityReportReason = typeof COMMUNITY_REPORT_REASONS[number][0]
export type CommunityReportKind = 'track' | 'creator' | 'cup-entry'
export interface BlockedCreator { readonly key: string; readonly name: string }
