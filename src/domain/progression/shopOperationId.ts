const SHOP_OPERATION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export function isShopOperationId(value: unknown): value is string {
  return typeof value === 'string' && SHOP_OPERATION_ID.test(value)
}
