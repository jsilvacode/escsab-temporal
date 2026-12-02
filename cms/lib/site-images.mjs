export function siteImageSlots(site = {}) {
  const appearance = site.appearance;
  const banners = Array.isArray(appearance?.sidebarBanners) ? appearance.sidebarBanners : [];
  return [
    { item: appearance?.brand, key: "logo" },
    { item: appearance?.header, key: "image" },
    { item: appearance?.library, key: "image" },
    { item: site.seo, key: "image" },
    { item: site.seo, key: "favicon" },
    ...banners.map(item => ({ item, key: "image" })),
  ].filter(({ item }) => item && typeof item === "object" && !Array.isArray(item));
}

export function resolveSiteImages(input, findImage) {
  const fields = structuredClone(input);
  for (const { item, key } of siteImageSlots(fields)) {
    const asset = key + "Asset";
    const id = item[asset + "Id"];
    delete item[asset + "Id"];
    delete item[asset];
    if (id) {
      const image = findImage(id);
      if (image?.kind !== "image") throw new Error("Selecciona otra vez la imagen antes de guardar.");
      item[asset] = image;
    }
  }
  return fields;
}
