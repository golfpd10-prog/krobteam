import MainLayout from "@/components/layout/MainLayout";
import ChannelAvatar from "@/components/ui/ChannelAvatar";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";

type Conversation = {
  session_id: string;
  tenant_id: string | null;
  user_id: string | null;
  channel: string | null;
  total_messages: number;
  started_at: string;
  last_message_at: string;
  latest_user_message: string | null;
  latest_ai_message: string | null;
};

async function getConversations(): Promise<Conversation[]> {
  const baseUrl =
    process.env.APP_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "http://127.0.0.1:3000";

  try {
    const response = await fetch(`${baseUrl}/api/conversations`, {
      cache: "no-store",
    });

    if (!response.ok) {
      return [];
    }

    return response.json();
  } catch {
    return [];
  }
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

function shortenUserId(userId: string | null) {
  if (!userId) {
    return "Unknown customer";
  }

  if (userId.length <= 20) {
    return userId;
  }

  return `${userId.slice(0, 12)}...${userId.slice(-6)}`;
}

function shortenMessage(message: string | null) {
  if (!message) {
    return "-";
  }

  if (message.length <= 80) {
    return message;
  }

  return `${message.slice(0, 80)}...`;
}

export default async function ConversationsPage() {
  const conversations = await getConversations();

  const totalConversations = conversations.length;

  const totalMessages = conversations.reduce(
    (total, conversation) => total + conversation.total_messages,
    0,
  );

  const activeChannels = new Set(
    conversations
      .map((conversation) => conversation.channel)
      .filter(Boolean),
  ).size;

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <PageHeader
            eyebrow="Conversation Management"
            title="Conversations"
            description="ประวัติการสนทนาจริงจาก PostgreSQL"
          />

          <section className="mt-6 grid gap-4 sm:grid-cols-3">
            <StatCard
              label="Total Conversations"
              value={totalConversations}
            />

            <StatCard
              label="Total Messages"
              value={totalMessages}
            />

            <StatCard
              label="Active Channels"
              value={activeChannels}
              tone="success"
            />
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Conversation List
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                รายการบทสนทนาเรียงตามข้อความล่าสุด
              </p>
            </div>

            {conversations.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-slate-600">
                  No conversations found
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Customer
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Tenant
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Latest Customer Message
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Latest AI Reply
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Messages
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Last Message
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200 bg-white">
                    {conversations.map((conversation) => {
                      const channel = conversation.channel ?? "unknown";

                      return (
                        <tr
                          key={conversation.session_id}
                          className="transition-colors hover:bg-emerald-50/50"
                        >
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              <ChannelAvatar channel={channel} />

                              <div className="min-w-0">
                                <p
                                  className="max-w-64 truncate text-sm font-bold text-slate-950"
                                  title={conversation.user_id ?? ""}
                                >
                                  {shortenUserId(conversation.user_id)}
                                </p>

                                <p className="mt-1 text-xs font-medium uppercase text-slate-500">
                                  {channel}
                                </p>
                              </div>
                            </div>
                          </td>

                          <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                            {conversation.tenant_id ?? "Unassigned"}
                          </td>

                          <td className="max-w-sm px-6 py-4 text-sm text-slate-700">
                            <p title={conversation.latest_user_message ?? ""}>
                              {shortenMessage(
                                conversation.latest_user_message,
                              )}
                            </p>
                          </td>

                          <td className="max-w-sm px-6 py-4 text-sm text-slate-700">
                            <p title={conversation.latest_ai_message ?? ""}>
                              {shortenMessage(
                                conversation.latest_ai_message,
                              )}
                            </p>
                          </td>

                          <td className="whitespace-nowrap px-6 py-4 text-sm font-bold text-slate-800">
                            {conversation.total_messages.toLocaleString()}
                          </td>

                          <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                            {formatDate(conversation.last_message_at)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </MainLayout>
  );
}