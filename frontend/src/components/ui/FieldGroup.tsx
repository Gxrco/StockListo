/** With help on, one question of a form: its title beside the fields from `lg`, above them below
 * it. Otherwise it dissolves into the quick grid. The fields stay mounted either way. */
export function FieldGroup({ guided, title, hint, children }: { guided: boolean; title: string; hint: string; children: React.ReactNode }) {
  return <div className={guided ? "grid gap-5 py-8 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-12" : "contents"}>
    {guided && <div><h3 className="text-sm font-semibold text-gray-800">{title}</h3><p className="mt-1 text-sm text-gray-600">{hint}</p></div>}
    <div className={guided ? "min-w-0 space-y-5" : "contents"}>{children}</div>
  </div>;
}
