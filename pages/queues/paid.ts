// A row paid for: its yes/no column ticked, as the system, so nobody needs the right to edit the table.
// `ref` is `page:<page>:<table>:<row>:<field>`, as the pay route made it.
export default (ctx: any) => {
  const [kind, , table, row, field] = String(ctx.body.payload?.ref ?? "").split(":");
  if (kind !== "page" || !table?.startsWith("_page_") || !row || !field) return { ticked: false };
  ctx.collection(table).update(row, { [field]: true });
  return { ticked: true };
};
