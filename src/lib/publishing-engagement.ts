import { unstable_cache } from "next/cache";

import { db } from "@/lib/db";
import {
  fetchPageEngagementStats,
  FacebookGraphError,
  type PageEngagementStats,
} from "@/lib/facebook-graph";
import { decryptToken } from "@/lib/token-encryption";

type SocialAccountTokenRow = {
  page_id: string;
  access_token_ciphertext: string;
  access_token_iv: string;
};

async function fetchEngagementStatsForAccount(
  accountId: number,
): Promise<PageEngagementStats | null> {
  const result = await db.query<SocialAccountTokenRow>(
    `
      SELECT page_id, access_token_ciphertext, access_token_iv
      FROM social_accounts
      WHERE id = $1;
    `,
    [accountId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  try {
    const pageAccessToken = decryptToken(
      row.access_token_ciphertext,
      row.access_token_iv,
    );

    return await fetchPageEngagementStats(
      row.page_id,
      pageAccessToken,
    );
  } catch (error) {
    // Expired/revoked token, rate limit, deprecated field for this Page
    // type, etc. -- the connect page falls back to showing just the Page
    // name when this returns null, never an error for the whole page.
    console.error(
      `Failed to fetch engagement stats for social_account ${accountId}:`,
      error instanceof FacebookGraphError
        ? error.message
        : error,
    );

    return null;
  }
}

/**
 * Follower count shown on Company's "การเชื่อมต่อ" tab -- not real-time, so
 * cached 5 minutes to avoid a Graph API round trip on every page load
 * (same pattern as getOwnKnowledgeBases in owner-knowledge-bases.ts).
 */
export const getPageEngagementStats = unstable_cache(
  fetchEngagementStatsForAccount,
  ["publishing-page-engagement-stats"],
  { revalidate: 300 },
);
