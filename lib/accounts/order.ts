/** USD first, then the example currencies, each group by name. The accounts list opens sorted like this. */
export const currencyFirstKey = (a: { currency: string; name: string }) =>
  `${a.currency === "USD" ? 0 : 1}${a.currency}${a.name.toLowerCase()}`;
