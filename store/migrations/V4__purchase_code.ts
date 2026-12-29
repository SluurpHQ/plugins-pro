// A purchase keeps the discount code it was bought with (`code`): the sale shows it, and the code is marked used by
// the purchase that paid with it.
export default (ctx: any) => {
  const c = ctx.collections.get("_store_purchases");
  if (c.schema.some((f: any) => f.name === "code")) return;
  ctx.collections.update("_store_purchases", { schema: [...c.schema, { name: "code", type: "text" }], indexes: c.indexes });
};
