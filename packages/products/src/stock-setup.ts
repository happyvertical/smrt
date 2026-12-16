// Register the built manifest before the setup operation loads its models.
import './__smrt-register__.js';

export {
  productStockActivationModelIds,
  productStockForms,
  productStockProtectedModelIds,
  productStockRecipeSurface,
  productStockSetupOperation,
  resolveStockProduct,
} from './lib/product-stock-setup.js';
