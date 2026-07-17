type ChannelAvatarProps = {
  channel: string;
};

function LineLogo() {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      className="h-7 w-7"
    >
      <rect
        width="48"
        height="48"
        rx="14"
        fill="#06C755"
      />

      <path
        d="M38 22.2C38 14.9 31.7 9 24 9S10 14.9 10 22.2c0 6.5 5 11.9 11.8 13 .5.1 1.2.3 1.4.8.2.4.1 1.1.1 1.5l-.2 1.4c-.1.4-.3 1.7 1.5.9 1.8-.8 9.5-5.6 13-9.6 2.4-2.6 3.4-5.2 3.4-8Z"
        fill="white"
      />

      <text
        x="24"
        y="25.5"
        textAnchor="middle"
        fontSize="9"
        fontWeight="800"
        fill="#06C755"
        fontFamily="Arial, sans-serif"
      >
        LINE
      </text>
    </svg>
  );
}

function DefaultChannelIcon({
  channel,
}: {
  channel: string;
}) {
  const label = channel.slice(0, 2).toUpperCase();

  return (
    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-[10px] font-bold text-white">
      {label || "CH"}
    </div>
  );
}

export default function ChannelAvatar({
  channel,
}: ChannelAvatarProps) {
  const normalizedChannel = channel
    .trim()
    .toLowerCase();

  return (
    <div
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white shadow-sm"
      title={channel}
      aria-label={`${channel} channel`}
    >
      {normalizedChannel === "line" ? (
        <LineLogo />
      ) : (
        <DefaultChannelIcon channel={channel} />
      )}
    </div>
  );
}