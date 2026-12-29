// Licences say where they came from (`origin`: "Paid €19.00", "Code MOJO-… (100% off, for Ana)", "Issued in the admin"),
// in a column of their own: not in the signed key, so it can be told without changing what the software checks.
export default (ctx: any) => {
  const c = ctx.collections.get("_licenses");
  if (c.schema.some((f: any) => f.name === "origin")) return;
  ctx.collections.update("_licenses", { schema: [...c.schema, { name: "origin", type: "text" }], indexes: c.indexes });
};
