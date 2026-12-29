import test from 'node:test';
import assert from 'node:assert/strict';
import { productsFromRows, withVariants } from '../src/modules/graphs/graphs.products';

test('products: Shopify rows become products with their variants', () => {
  const [mug, shirt] = productsFromRows([
    { id: '2', title: 'T-shirt', status: 'active', vendor: 'Acme', product_type: 'Shirts', tags: 'bio, new', total_inventory: 7, min_price: 20, max_price: 25, currency: 'eur',
      image_url: '//cdn.example.test/shirt.jpg', url: 'https://shop.example.test/t', created_at: '2026-01-02T10:00:00Z' },
    { id: '1', title: 'Mug', status: 'DRAFT', total_inventory: null, min_price: 9, max_price: 9, currency: 'EUR', image_url: '' },
  ], [
    { id: '21', product_id: '2', title: 'S', sku: 'TS-S', price: 20, inventory_quantity: 3, image_url: '' },
    { id: '22', product_id: '2', title: 'M', sku: 'TS-M', price: 25, compare_at_price: 30, inventory_quantity: 4, image_url: '' },
    { id: '11', product_id: '1', title: 'Default Title', sku: 'MUG', price: 9, inventory_quantity: null, image_url: 'https://cdn.example.test/mug.jpg' },
  ]);
  assert.equal(mug.title, 'Mug', 'sorted by title');
  assert.equal(mug.status, 'draft');
  assert.equal(mug.reference, 'MUG', 'a single variant gives its SKU');
  assert.equal(mug.image, 'https://cdn.example.test/mug.jpg', 'falls back to a variant picture');
  assert.equal(mug.variants[0].title, '', 'Shopify default variant has no title');
  assert.equal(mug.stock, null);
  assert.deepEqual([shirt.currency, shirt.stock, shirt.minPrice, shirt.maxPrice, shirt.image], ['EUR', 7, 20, 25, 'https://cdn.example.test/shirt.jpg']);
  assert.deepEqual(shirt.tags, ['bio', 'new']);
  assert.deepEqual(shirt.variants.map((variant) => [variant.sku, variant.stock, variant.compareAtPrice]), [['TS-S', 3, null], ['TS-M', 4, 30]]);
});

test('products: PrestaShop rows read the category, reference and wholesale price', () => {
  const [product] = productsFromRows([
    { id: '5', title: 'Lamp', status: 'active', vendor: 'Lux', product_type: 'Lighting', category: 'Lighting', reference: 'LMP', barcode: '123', price: 40, wholesale_price: 12.5,
      total_inventory: 2, min_price: 40, max_price: 40, currency: 'EUR', image_url: 'https://shop.example.test/img/p/5/5.jpg' },
  ], [{ id: '5-0', product_id: '5', title: '', sku: 'LMP', price: 40, inventory_quantity: 2 }]);
  assert.deepEqual([product.category, product.reference, product.barcode, product.cost, product.stock], ['Lighting', 'LMP', '123', 12.5, 2]);
  const [free] = productsFromRows([{ id: '6', title: 'Sample', wholesale_price: 0 }], []);
  assert.equal(free.cost, null, 'a purchase price of 0 means none was entered');
  assert.deepEqual([free.minPrice, free.stock, free.status], [null, null, 'active']);
});

test('products: "Products (ready)" rows carry their variants nested', () => {
  const ready = withVariants([{ id: '2', title: 'T-shirt' }, { id: '1', title: 'Mug' }], [
    { id: '21', product_id: '2', title: 'S', sku: 'TS-S', price: 20 }, { id: '11', product_id: '1', title: 'Default Title', sku: 'MUG', price: 9 }, { id: '99', title: 'orphan' },
  ]);
  assert.deepEqual(ready.map((row) => [row.title, (row.variants as unknown[]).length]), [['T-shirt', 1], ['Mug', 1]]);
  const [mug, shirt] = productsFromRows(ready);
  assert.deepEqual([mug.reference, mug.minPrice, shirt.variants[0].sku], ['MUG', 9, 'TS-S']);
  const [filtered] = productsFromRows([{ id: '3', title: 'Lamp', variants: [{ id: '31', sku: 'LMP', price: 40 }] }]);
  assert.equal(filtered.variants[0].sku, 'LMP', 'a nested variant without product_id belongs to its row');
});
