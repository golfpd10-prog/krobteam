export default function AdminPreviewNotice() {
  return (
    <div className="mx-auto max-w-2xl px-6 py-16 text-center">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-6 py-8">
        <h2 className="text-lg font-bold text-amber-950">
          Admin Preview Mode
        </h2>

        <p className="mt-2 text-sm leading-6 text-amber-800">
          Admin accounts aren&apos;t linked to a specific store, so there is
          no data to show on this page — log in with an Owner account to
          see real store data.
        </p>
      </div>
    </div>
  );
}
