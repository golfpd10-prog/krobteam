type PageHeaderProps = {
  eyebrow?: string;
  title: string;
  description?: string;
};

export default function PageHeader({
  eyebrow,
  title,
  description,
}: PageHeaderProps) {
  return (
    <div>
      {eyebrow ? (
        <p className="text-sm font-semibold uppercase tracking-wider text-emerald-600">
          {eyebrow}
        </p>
      ) : null}

      <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
        {title}
      </h1>

      {description ? (
        <p className="mt-2 text-sm text-slate-600">
          {description}
        </p>
      ) : null}
    </div>
  );
}