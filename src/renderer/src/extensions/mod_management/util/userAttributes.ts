/**
 * AuraForge: the details of a mod a user can change, and what History calls each. Everything else
 * stored with a mod is the app's own bookkeeping and stays out of History.
 */
export const USER_ATTRIBUTES: Readonly<Record<string, string>> = {
  customFileName: "name",
  notes: "notes",
  category: "category",
  color: "highlight colour",
  icon: "highlight icon",
  source: "source",
  modId: "Nexus Mods number",
  variant: "variant",
};

/** Whether a mod's detail is one the user changes. */
export const isUserAttribute = (attribute: string): boolean =>
  Object.hasOwn(USER_ATTRIBUTES, attribute);
