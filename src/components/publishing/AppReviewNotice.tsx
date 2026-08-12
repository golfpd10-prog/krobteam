// Static banner, not dismissible -- this is meant to stay visible for the
// whole window while KrobTeam's Facebook App Review (pages_read_engagement
// / pages_manage_posts, see facebook-graph.ts's OAuth scope comment) is
// still pending, not a one-time toast. There's no live flag anywhere in
// this codebase that tracks review status (it's tracked in Meta's own
// developer dashboard), so this must be removed/updated by hand once the
// Owner confirms the app has been approved -- don't leave it up
// indefinitely after that happens.
export default function AppReviewNotice() {
  return (
    <div className="mb-5 rounded-[14px] border border-amber-200 bg-amber-50 px-4 py-3 text-[12.5px] text-amber-800">
      <span className="font-semibold">
        Additional permissions pending Facebook App Review
      </span>{" "}
      — some data, such as follower counts, may be incomplete or slow to
      update until Facebook approves the additional permissions request.
    </div>
  );
}
