/** Shopify's answers meaning "approve the app on Shopify": not installed yet, or a store outside the app's organization. */
export const needsShopifyApproval = (message: string) => /not installed|app_not_installed|shop_not_permitted|another organization|same organization/i.test(message);
