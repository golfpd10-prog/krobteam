import MainLayout from "@/components/layout/MainLayout";
import ChannelAvatar from "@/components/ui/ChannelAvatar";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import StatusBadge from "@/components/ui/StatusBadge";

type Customer = {
  tenant_id: string | null;
  user_id: string;
  channel: string;
  status: "active" | "inactive";
  total_sessions: number;
  total_messages: number;
  first_seen_at: string;
  last_activity: string;
};

async function getCustomers(): Promise<Customer[]> {
  const baseUrl =
    process.env.APP_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "http://127.0.0.1:3000";

  try {
    const response = await fetch(
      `${baseUrl}/api/customers`,
      {
        cache: "no-store",
      },
    );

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

function shortenUserId(userId: string) {
  if (userId.length <= 20) {
    return userId;
  }

  return `${userId.slice(0, 12)}...${userId.slice(-6)}`;
}

export default async function CustomersPage() {
  const customers = await getCustomers();

  const totalCustomers = customers.length;

  const activeCustomers = customers.filter(
    (customer) => customer.status === "active",
  ).length;

  const totalMessages = customers.reduce(
    (total, customer) =>
      total + customer.total_messages,
    0,
  );

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <PageHeader
            eyebrow="Customer Management"
            title="Customers"
            description="ข้อมูลลูกค้าจริงจาก PostgreSQL"
          />

          <section className="mt-6 grid gap-4 sm:grid-cols-3">
            <StatCard
              label="Total Customers"
              value={totalCustomers}
            />

            <StatCard
              label="Active Customers"
              value={activeCustomers}
              tone="success"
            />

            <StatCard
              label="Total Messages"
              value={totalMessages}
            />
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Customer List
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                ผู้ใช้งานที่เคยสนทนากับระบบ
              </p>
            </div>

            {customers.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-slate-600">
                  No customers found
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
                        Channel
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Sessions
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Messages
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Status
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Last Activity
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200 bg-white">
                    {customers.map((customer) => (
                      <tr
                        key={`${customer.tenant_id ?? "none"}-${customer.user_id}-${customer.channel}`}
                        className="transition-colors hover:bg-emerald-50/50"
                      >
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <ChannelAvatar
                              channel={customer.channel}
                            />

                            <div className="min-w-0">
                              <p
                                className="max-w-72 truncate text-sm font-bold text-slate-950"
                                title={customer.user_id}
                              >
                                {shortenUserId(
                                  customer.user_id,
                                )}
                              </p>

                              <p className="mt-1 text-xs font-medium text-slate-500">
                                First seen{" "}
                                {formatDate(
                                  customer.first_seen_at,
                                )}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                          {customer.tenant_id ??
                            "Unassigned"}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4">
                          <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold uppercase text-emerald-800">
                            {customer.channel}
                          </span>
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-bold text-slate-800">
                          {customer.total_sessions.toLocaleString()}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-bold text-slate-800">
                          {customer.total_messages.toLocaleString()}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4">
                          <StatusBadge
                            status={customer.status}
                          />
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                          {formatDate(
                            customer.last_activity,
                          )}
                        </td>
                      </tr>
                    ))}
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