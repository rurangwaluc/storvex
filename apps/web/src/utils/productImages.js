function cleanString(value) {
  return String(value || "").trim();
}

export function getProductImageUrl(image) {
  if (typeof image === "string") {
    return cleanString(image);
  }

  return cleanString(
    image?.url ||
      image?.publicUrl ||
      image?.imageUrl,
  );
}

export function isApprovedProductImage(image) {
  if (!image || typeof image === "string") {
    return false;
  }

  return (
    image.isMarketplaceApproved === true &&
    cleanString(image.imageType).toUpperCase() ===
      "CLEANED" &&
    Boolean(getProductImageUrl(image))
  );
}

export function getApprovedProductImages(product) {
  const images = Array.isArray(product?.images)
    ? product.images
    : [];

  return images
    .filter(isApprovedProductImage)
    .sort(
      (left, right) =>
        Number(Boolean(right?.isPrimary)) -
        Number(Boolean(left?.isPrimary)),
    );
}

export function getApprovedProductImage(product) {
  return getApprovedProductImages(product)[0] || null;
}

export function getApprovedProductImageUrl(product) {
  return getProductImageUrl(
    getApprovedProductImage(product),
  );
}


// STORVEX_INTERNAL_INVENTORY_IMAGE_DISPLAY_V1
// Internal inventory may display saved original photographs.
// Marketplace publication continues using getApprovedProductImages.
export function getInventoryProductImages(product) {
  const images = Array.isArray(product?.images)
    ? product.images
    : [];

  const originals = images.filter(
    (image) =>
      String(image?.imageType || "ORIGINAL").toUpperCase() === "ORIGINAL" &&
      Boolean(getProductImageUrl(image))
  );

  const candidates = originals.length
    ? originals
    : getApprovedProductImages(product);

  return [...candidates].sort(
    (left, right) =>
      Number(Boolean(right?.isPrimary)) -
      Number(Boolean(left?.isPrimary)) ||
      Number(left?.sortOrder ?? 0) -
      Number(right?.sortOrder ?? 0)
  );
}
