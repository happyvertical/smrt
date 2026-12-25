// Register the built manifest before the setup operation loads its models.
import './__smrt-register__.js';

export {
  listStockProducts,
  productStockActivationModelIds,
  productStockForms,
  productStockProtectedModelIds,
  productStockRecipeSurface,
  productStockSetupOperation,
  resolveStockProduct,
  type StockProduct,
} from './lib/product-stock-setup.js';
