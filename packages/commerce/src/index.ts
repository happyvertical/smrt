/**
 * @happyvertical/smrt-commerce
 *
 * Commerce models for the SMRT framework - contracts, fulfillments, payments.
 *
 * Key concepts:
 * - Customer/Vendor link to Profile (from smrt-profiles)
 * - Contract uses STI for different types (Estimate, Order, Lease, etc.)
 * - Payment integrates with smrt-ledgers for journal entries
 *
 * @example
 * ```typescript
 * import {
 *   Customer,
 *   CustomerCollection,
 *   Order,
 *   ContractCollection,
 *   Payment,
 *   PaymentCollection,
 * } from '@happyvertical/smrt-commerce';
 *
 * // Create collections
 * const customers = await CustomerCollection.create({
 *   persistence: { type: 'sql', url: 'commerce.db' }
 * });
 *
 * // Create a customer linked to a profile
 * // Every money value is integer minor units — $100.00 is 10000 (#2401).
 * const customer = await customers.create({
 *   profileId: 'profile-uuid',
 *   creditLimit: 1000000, // $10,000.00
 *   paymentTerms: 'Net 30'
 * });
 * await customer.save();
 *
 * // Create an order
 * const contracts = await ContractCollection.create(customer.options);
 * const order = await contracts.create({
 *   _meta_type: 'Order',
 *   customerId: customer.id,
 *   totalAmount: 150000 // $1,500.00
 * });
 * await order.save();
 *
 * // Record payment with ledger integration
 * const payments = await PaymentCollection.create(order.options);
 * const payment = await payments.create({
 *   contractId: order.id,
 *   customerId: customer.id,
 *   amount: 150000
 * });
 * await payment.save();
 *
 * await payment.recordPayment({
 *   ledgerId: ledger.id,
 *   receivablesAccountId: arAccount.id,
 *   cashAccountId: bankAccount.id
 * });
 * ```
 *
 * @packageDocumentation
 */

// Self-register this package's manifest before any @smrt() decorator fires
// downstream. Must come first so the side effect runs ahead of the class
// module loads below. See __smrt-register__.ts for issue #1132 context.
import './__smrt-register__.js';

// Tenant-scoped accounting connection (#5136)
export * from './accounting-connection.js';
export * from './accounting-live-gate.js';
export * from './accounting-mapping.js';
export * from './accounting-payment-sync.js';
export * from './accounting-provider-adapters.js';
// Billing-period close, provider events, prepaid credit (#3060)
export * from './billing/index.js';
export { AccountingConnectionCollection } from './collections/AccountingConnectionCollection.js';
export { AccountingMappingCollection } from './collections/AccountingMappingCollection.js';
export {
  AccountingInvoiceReadbackCollection,
  AccountingPaymentSyncCollection,
} from './collections/AccountingSyncRecordCollections.js';
export {
  HistoricalCustomerFundsAllocationCollection,
  HistoricalCustomerFundsCollection,
} from './collections/HistoricalCustomerFundsCollections.js';
export { HistoricalSalesLineCollection } from './collections/HistoricalSalesLineCollection.js';
export {
  ContractCollection,
  ContractLineItemCollection,
  type CreatePayoutFromPaymentArgs,
  CustomerCollection,
  DocumentTaxCollection,
  type DocumentTaxReportFact,
  type DocumentTaxReportFactsOptions,
  FulfillmentCollection,
  FulfillmentLineItemCollection,
  InvoiceCollection,
  InvoiceLineItemCollection,
  type InvoiceNumberOptions,
  type InvoiceTaxReportFact,
  type InvoiceTaxReportFactsOptions,
  PaymentAllocationCollection,
  PaymentCollection,
  PaymentInstrumentCollection,
  PaymentIntentCollection,
  type PaymentIntentIdempotencyArgs,
  type PaymentIntentSeed,
  PayoutCollection,
  PurchaseContractCollection,
  type RefreshTaxSummaryReportOptions,
  SalesContractCollection,
  TaxCodeCollection,
  TaxComponentCollection,
  TaxSettingsCollection,
  type TaxSummaryContributorDrilldown,
  type TaxSummaryContributorDrilldownOptions,
  type TaxSummaryDrilldownContributor,
  type TaxSummaryDrilldownPending,
  type TaxSummaryExpenseSource,
  type TaxSummaryInvoiceDrilldownOptions,
  type TaxSummaryLedgerDrilldownFact,
  type TaxSummaryLedgerDrilldownSource,
  type TaxSummaryLedgerSource,
  TaxSummaryReportCollection,
  type TaxSummaryReportMeasure,
  type TaxSummaryReportRefreshResult,
  TenantPaymentAccountCollection,
  UNPAID_STATUSES,
  VendorCollection,
} from './collections/index.js';
export { PurchasePriceObservationCollection } from './collections/PurchasePriceObservationCollection.js';
export {
  COMMERCE_INVOICE_LINE_ADD_TOOL_SLUG,
  COMMERCE_INVOICE_LINE_UPDATE_TOOL_SLUG,
  COMMERCE_INVOICE_PREVIEW_TOOL_SLUG,
  COMMERCE_TAX_CODES_LIST_TOOL_SLUG,
  createCommerceMoneyTools,
} from './commerce-money-tools.js';
// Tenant-owned connected payment accounts (#3831)
export {
  CONNECTED_PAYMENTS_DEFAULT_BACKEND,
  type ConnectedCheckout,
  ConnectedPaymentError,
  type ConnectedPaymentErrorCode,
  type ConnectedPaymentGateway,
  type ConnectedPaymentSecretReader,
  type ConnectedPaymentWebhookResult,
  type ConnectedRefund,
  type ConnectedSettlementAccounts,
  type CreateConnectedCheckoutInput,
  type CreateStripeConnectGatewayInput,
  type CreateTenantOnboardingLinkInput,
  createConnectedCheckout,
  createStripeConnectGateway,
  createTenantOnboardingLink,
  getTenantPaymentAccount,
  type HandleConnectedPaymentWebhookInput,
  handleConnectedPaymentWebhook,
  type LinkTenantPaymentAccountInput,
  linkTenantPaymentAccount,
  type OnboardTenantPaymentAccountInput,
  onboardTenantPaymentAccount,
  type RefundConnectedPaymentInput,
  type ResolveConnectedSettlementAccounts,
  refreshTenantPaymentAccount,
  refundConnectedPayment,
  requireEnabledTenantPaymentAccount,
  setTenantPaymentAccountDisabled,
  setTenantPaymentFeePolicy,
  stripeConnectSecretNames,
  type TenantPaymentAccountKey,
} from './connected-payments.js';
export type {
  ApproveContractBillingScheduleInput,
  ContractBillingMilestone,
  ContractBillingSchedule,
  ContractBillingScheduleRevision,
  ContractMilestoneClaim,
  ContractMilestoneInvoiceMoney,
  IssueContractMilestoneInvoiceInput,
} from './contract-billing-schedule.js';
export {
  allocateContractMilestones,
  approveContractBillingSchedule,
  getContractBillingSchedule,
  issueContractMilestoneInvoice,
} from './contract-billing-schedule.js';
export {
  type AvailableRefundInput,
  allocateFrozenCredit,
  calculateAvailableRefund,
  type FrozenCreditAllocation,
  type FrozenCreditAllocationResult,
  type FrozenCreditRequest,
  type FrozenCreditSourceLine,
  type IssuedCreditConsumption,
} from './credit-allocation.js';
export {
  type AllocateCustomerFundsInput,
  allocateCustomerFunds,
  type CustomerFundsFacts,
  type CustomerFundsOperation,
  type CustomerFundsPolicy,
  type CustomerFundsReleaseEvidence,
  getCustomerFundsFacts,
  type RecordCustomerFundsInput,
  type RefundCustomerFundsInput,
  type ReverseCustomerFundsAllocationInput,
  recordCustomerFunds,
  refundCustomerFunds,
  reverseCustomerFundsAllocation,
} from './customer-funds.js';
export * from './document-lines.js';
export {
  type GetInvoiceMoneyFactsInput,
  getInvoiceMoneyFacts,
  type InvoiceMoneyFacts,
  type PreviewInvoiceMoneyInput,
  type PreviewInvoiceMoneyResult,
  previewInvoiceMoney,
} from './document-money.js';
export type {
  ConvertEstimateToOrderInput,
  ConvertedEstimateOrder,
} from './estimate-conversion.js';
export {
  convertEstimateToOrder,
  findOrderForEstimate,
} from './estimate-conversion.js';
export {
  applyHistoricalCustomerFunds,
  getHistoricalCustomerFundsPosition,
  getHistoricalCustomerFundsSnapshot,
  recordHistoricalCustomerAllocation,
  recordHistoricalCustomerFunds,
  refundHistoricalCustomerFunds,
} from './historical-customer-funds.js';
export type * from './historical-customer-funds-types.js';
export {
  commerceHistoricalSalesPermissions,
  getHistoricalSale,
  type HistoricalSaleAmountBasis,
  type HistoricalSaleInput,
  type HistoricalSaleLine,
  type HistoricalSaleReceipt,
  type HistoricalSaleSummary,
  type HistoricalSalesScope,
  historicalSaleAmountFromUnitPrice,
  listHistoricalSales,
  recordHistoricalSale,
  reportHistoricalSales,
} from './historical-sales-log.js';
export {
  getHistoricalSalesMoney,
  readHistoricalSalesLines,
  recordHistoricalSalesMoney,
  validateHistoricalSalesMoneyFacts,
} from './historical-sales-money.js';
export {
  type HistoricalSalesHeaderReportFact,
  HistoricalSalesTaxClassificationRequired,
  listHistoricalSalesHeaderFacts,
} from './historical-sales-reports.js';
export type * from './historical-sales-types.js';
export {
  type FrozenAccountingReconciliationReady,
  type FrozenAccountingSyncResult,
  type FrozenInvoiceAccountingInput,
  type FrozenInvoiceAccountingOptions,
  type FrozenInvoiceAccountingSnapshot,
  loadFrozenInvoiceAccountingSnapshot,
  type QuickBooksFrozenInvoiceMapping,
  type QuickBooksPilotCommand,
  type QuickBooksPilotFixture,
  type ReconcileFrozenInvoiceAccountingInput,
  readFrozenAccountingSyncState,
  reconcileFrozenInvoiceAccountingSync,
  runQuickBooksPilot,
  type SyncFrozenInvoiceToAccountingInput,
  syncFrozenInvoiceToAccounting,
  toFrozenInvoiceAccountingInput,
} from './invoice-accounting-sync.js';
// Collections
export {
  type LoadInvoiceDocumentInput,
  loadInvoiceDocument,
} from './invoice-document.js';
export type {
  InvoiceDocumentData,
  InvoiceDocumentLine,
  InvoiceDocumentParty,
  InvoiceDocumentPayment,
  InvoiceDocumentRegistration,
  InvoiceDocumentTax,
} from './invoice-document-types.js';
export {
  type InvoiceMcpGetResult,
  serializeInvoiceMcpGet,
} from './invoice-mcp.js';
export * from './invoice-payments.js';
export {
  type InvoiceRecordCreditNote,
  type InvoiceRecordScreenData,
  type InvoiceRecordStoredTotals,
  type InvoiceRecordTaxComponent,
  invoiceRecordStoredTotals,
  type LoadInvoiceRecordScreenDataInput,
  loadInvoiceRecordScreenData,
} from './invoice-record-screen.js';
export {
  configureInvoiceRetention,
  type InvoiceRetentionCommand,
  releaseInvoiceRetention,
} from './invoice-retention.js';
export {
  type PostInvoiceRevenueResult,
  type PostPendingInvoiceRevenueOptions,
  type PostPendingInvoiceRevenueResult,
  postInvoiceRevenueToSettlementChart,
  postPendingInvoiceRevenue,
  reverseCancelledInvoiceRevenue,
} from './invoice-revenue-sweep.js';
export {
  bindInvoiceLineSource,
  type InvoiceSourceBindingHandler,
  registerInvoiceSourceBinding,
  unbindInvoiceLineSource,
} from './invoice-source-binding.js';
export {
  type InvoiceEditorStorageEngine,
  type InvoiceEditorStorageMigrationResult,
  type InvoiceEditorStoragePreflight,
  migrateInvoiceEditorStorage,
  preflightInvoiceEditorStorage,
} from './migrations/invoiceEditorStorage.js';
// Money conventions and the major-units → minor-units migration (#2401)
export {
  COMMERCE_MONEY_COLUMNS,
  COMMERCE_MONEY_MINOR_UNITS_BACKFILL,
  COMMERCE_NATIVE_UNIT_COLUMNS,
  migrateCommerceMoneyToMinorUnits,
  preflightCommerceMoneyMinorUnits,
} from './migrations/moneyMinorUnits.js';
export {
  type CommerceContractTypeGroup,
  type CommercePartyLinkRow,
  type CommercePartyLinksPreflight,
  preflightCommercePartyLinks,
} from './migrations/partyLinks.js';
export {
  AccountingConnection,
  type AccountingConnectionEnvironment,
  type AccountingConnectionOptions,
  type AccountingConnectionProvider,
  type AccountingConnectionStatus,
} from './models/AccountingConnection.js';
export {
  AccountingMapping,
  type AccountingMappingKind,
  type AccountingMappingOptions,
  type AccountingMappingStatus,
} from './models/AccountingMapping.js';
export {
  AccountingInvoiceReadback,
  AccountingPaymentSync,
  type AccountingPaymentSyncStatus,
  type AccountingReadbackStatus,
} from './models/AccountingSyncRecords.js';
export { CommerceOrderAction } from './models/CommerceOrderAction.js';
export {
  HistoricalCustomerFunds,
  type HistoricalCustomerFundsOptions,
} from './models/HistoricalCustomerFunds.js';
export {
  HistoricalCustomerFundsAllocation,
  type HistoricalCustomerFundsAllocationOptions,
} from './models/HistoricalCustomerFundsAllocation.js';
export {
  HistoricalSale,
  HistoricalSaleSourceRow,
} from './models/HistoricalSale.js';
// Exact original issued-sales money and immutable source line identities.
export {
  HistoricalSalesLine,
  type HistoricalSalesLineOptions,
} from './models/HistoricalSalesLine.js';
// Models
export {
  Agreement,
  BillingAccount,
  type BillingCloseKind,
  BillingLineSource,
  type BillingLineSourceType,
  BillingPaymentAttempt,
  type BillingPaymentAttemptFlag,
  type BillingPaymentAttemptPurpose,
  type BillingPaymentAttemptTransition,
  BillingPeriodClose,
  type BillingPeriodCloseStatus,
  type BillingStanding,
  Cart,
  type CommerceDocumentType,
  Contract,
  ContractLineItem,
  Customer,
  DocumentTax,
  type DocumentTaxOptions,
  deriveTenantPaymentAccountStatus,
  Estimate,
  Fulfillment,
  FulfillmentLineItem,
  Invoice,
  InvoiceLineItem,
  Lease,
  type LicenseRightsSnapshot,
  LicenseSale,
  Order,
  Payment,
  PaymentAllocation,
  PaymentInstrument,
  PaymentIntent,
  Payout,
  ProductionOrder,
  PurchaseContract,
  PurchaseOrder,
  SalesContract,
  SupplierQuote,
  TaxCode,
  TaxComponent,
  TaxSettings,
  TaxSummaryReport,
  type TaxSummaryReportRowKind,
  TenantPaymentAccount,
  type TenantPaymentAccountOptions,
  type TenantPaymentAccountStatus,
  type TenantPaymentCapabilitySnapshot,
  TenantPaymentDispute,
  type TenantPaymentEnvironment,
  TenantPaymentWebhookEvent,
  type TenantPaymentWebhookOutcome,
  Vendor,
  WholesaleOrder,
} from './models/index.js';
export {
  ProcurementRfqInvitationRecord,
  ProcurementRfqRecord,
  ProcurementRfqResponseRevisionRecord,
  ProcurementRfqRevisionRecord,
} from './models/ProcurementRfq.js';
export { PurchasePriceObservation } from './models/PurchasePriceObservation.js';
export {
  assertIntegerMinorUnits,
  calculateMoneyDocument,
  type LineAmountType,
  type MoneyDiscountInput,
  type MoneyDocumentResult,
  type MoneyDocumentTaxResult,
  type MoneyLineInput,
  type MoneyLineResult,
  type MoneyTaxCodeInput,
  type MoneyValidationCode,
  MoneyValidationError,
  type ResolvableTaxCodeInput,
  type ResolvedLineTaxCode,
  type ResolveLineTaxCodeContext,
  type ResolveLineTaxCodeInput,
  resolveLineTaxCode,
  type TaxCodeAppliesTo,
  type TaxCodeKind,
  type TaxCodeResolutionSource,
  type TaxComponentInput,
  type TaxRoundingScope,
} from './money.js';
export * from './observed-purchase-price.js';
export * from './order-actions.js';
export {
  type CommerceStockLocationValidator,
  normalizeCommerceStockBindingSettings,
  openOrderCodeReason,
  validateCommerceStockBindingSettings,
} from './order-stock-binding.js';
export { commerceStockForms } from './order-stock-forms.js';
export * from './order-stock-recipes.js';
export * from './order-stock-surface.js';
export {
  loadOrdinaryCreditAccountingSnapshot,
  type OrdinaryCreditReviewScope,
  type OrdinaryInvoiceAccountingState,
  type ReconcileOrdinaryAccountingStepInput,
  type ReconcileOrdinaryCreditAccountingInput,
  readOrdinaryInvoiceAccountingState,
  reconcileOrdinaryAccountingStep,
  reconcileOrdinaryBaseInvoice,
  reconcileOrdinaryCreditAccounting,
  type SyncOrdinaryCreditToAccountingInput,
  type SyncOrdinaryInvoiceToAccountingInput,
  type SyncOrdinaryRefundToAccountingInput,
  syncOrdinaryCreditToAccounting,
  syncOrdinaryInvoiceToAccounting,
  syncOrdinaryRefundToAccounting,
  toOrdinaryCreditAccountingInput,
} from './ordinary-accounting.js';
// Customer and vendor contact rows posted by the party forms (#3501)
export {
  applyPartyContactIntent,
  DEFAULT_PARTY_CONTACT_FIELD_NAMES,
  normalizePartyContacts,
  PARTY_CONTACT_MAX_LENGTHS,
  type PartyContactErrorCode,
  type PartyContactField,
  type PartyContactFieldNames,
  type PartyContactFormSource,
  type PartyContactInput,
  type PartyContactIntents,
  PartyContactPartyNotFoundError,
  PartyContactPayloadError,
  type PartyContactRowErrors,
  PartyContactValidationError,
  readPartyContactRows,
  type SavePartyContactsOptions,
  savePartyContacts,
  validatePartyContactRows,
} from './party-contacts.js';
export {
  type PaymentReversalRefusalCode,
  PaymentReversalRefusedError,
  type ReversedPayment,
  type ReversedPaymentInvoice,
  type ReverseRecordedPaymentInput,
  reverseRecordedPayment,
} from './payment-reversal.js';
export * from './procurement-rfq.js';
export * from './procurement-rfq-types.js';
export {
  type QuickBooksPilotAcceptance,
  type QuickBooksPilotInvoiceEvidence,
  type QuickBooksPilotProjection,
  type QuickBooksPilotScope,
  type QuickBooksPilotTransaction,
  quickBooksPilotInvoiceId,
} from './quickbooks-pilot-evidence.js';
export {
  getReceivedPurchaseMoney,
  getReceivedSalesContractMoney,
  type ReceivedPurchaseMoneyFacts,
  type ReceivedPurchaseMoneyLine,
  type ReceivedPurchaseMoneySnapshot,
  type ReceivedPurchaseQuoteSource,
  ReceivedPurchaseTaxClassificationRequired,
  type ReceivedPurchaseTaxComponent,
  type ReceivedSalesContractMoneyFacts,
  type ReceivedSalesContractMoneySnapshot,
  type RecordReceivedPurchaseMoneyInput,
  type RecordReceivedSalesContractMoneyInput,
  recordReceivedPurchaseMoney,
  recordReceivedSalesContractMoney,
  validateReceivedPurchaseMoneyFacts,
} from './received-purchase-money.js';
export {
  AgreementsRecipe,
  CustomersRecipe,
  commerceStockProtectedModelIds,
  commerceStockRelationshipRegistrations,
  commerceVendorRelationshipRegistrations,
  commerceVendorSetupOperation,
  commerceVendorSetupProtectedModels,
  EstimatesRecipe,
  FulfillmentRecipe,
  HistoricalSalesRecipe,
  InvoicingRecipe,
  LeasesRecipe,
  LicensesRecipe,
  PurchasesRecipe,
  SalesRecipe,
  VendorsRecipe,
  WholesaleRecipe,
} from './recipes.js';
export type {
  ReconcileRetainedAccountingStepInput,
  ReconcileRetainedCreditAccountingInput,
  ReleaseRetainedInvoiceToAccountingInput,
  RetainedInvoiceAccountingState,
  SyncRetainedCreditToAccountingInput,
  SyncRetainedInvoiceToAccountingInput,
  SyncRetainedRefundToAccountingInput,
} from './retention-accounting.js';
export {
  loadRetainedCreditAccountingSnapshot,
  loadRetainedInvoiceAccountingSnapshot,
  readRetainedInvoiceAccountingState,
  reconcileRetainedAccountingStep,
  reconcileRetainedBaseInvoice,
  reconcileRetainedCreditAccounting,
  releaseRetainedInvoiceToAccounting,
  syncRetainedCreditToAccounting,
  syncRetainedInvoiceToAccounting,
  syncRetainedRefundToAccounting,
  toRetainedCreditAccountingInput,
  toRetainedInvoiceAccountingInput,
} from './retention-accounting.js';
export {
  calculateInvoicePayable,
  type InvoicePayableFacts,
  type InvoiceRetentionState,
} from './retention-money.js';
export {
  buildRevenueJournalEntries,
  type RevenueJournalDocumentInput,
  type RevenueJournalEntry,
  type RevenueJournalLineInput,
  type RevenueJournalOptions,
  type RevenueJournalResult,
  type RevenueJournalTaxInput,
} from './revenue-journal.js';
export {
  type GetSellerIdentityInput,
  getSellerIdentity,
  type SaveSellerIdentityInput,
  type SellerIdentity,
  saveSellerIdentity,
} from './seller-identity.js';
export {
  readSellerIdentityForm,
  SELLER_IDENTITY_FIELD_NAMES,
  type SellerIdentityFormInput,
} from './seller-identity-form.js';
export type { SellerSnapshot } from './seller-snapshot.js';
export {
  type EnsureTenantSettlementAccountsOptions,
  ensureTenantSettlementAccounts,
  SETTLEMENT_ACCOUNTS,
  type TenantSettlementAccounts,
} from './settlement-accounts.js';
export {
  applyCommerceCookbookSettings,
  applyCookbookTaxSettings,
  applyTaxCodeExamplePack,
  COMMON_TAX_CODE_EXAMPLE_PACK,
  type CommerceTenantBootstrap,
  type CookbookTaxSettingsInput,
  cookbookTaxSettings,
  type EnsureCommerceTenantOptions,
  ensureCommerceTenant,
  ensureTenantTaxCodes,
  STANDARD_TAX_CODES,
  type TaxCodeExamplePack,
} from './tax/index.js';
export {
  aggregateTaxSummary,
  type TaxSummaryComponentMapping,
  type TaxSummaryComponentRow,
  type TaxSummaryDirection,
  type TaxSummaryExpenseFact,
  type TaxSummaryInput,
  type TaxSummaryKindRow,
  type TaxSummaryLedgerMovement,
  type TaxSummaryReconciliationRow,
  type TaxSummaryResult,
  type TaxSummarySourceScope,
  type TaxSummaryStoredFact,
  type TaxSummaryWarning,
} from './tax-summary.js';
export {
  buildTaxSummaryReportAdapterDescriptor,
  createTaxSummaryMaterializedReportHost,
  drilldownTaxSummaryContributors,
  drilldownTaxSummaryInvoiceFacts,
  TAX_SUMMARY_REPORT_ADAPTER,
  type TaxSummaryMaterializedReportDrilldownSources,
  type TaxSummaryMaterializedReportHostOptions,
} from './tax-summary-report-adapter.js';
// Types
export {
  type Address,
  type CancelRevenueOptions,
  ContractStatus,
  ContractType,
  CustomerStatus,
  CustomerType,
  FulfillmentStatus,
  FulfillmentType,
  type InvoiceCollectionMethod,
  type InvoiceCreditCalculationBasis,
  type InvoiceKind,
  InvoiceStatus,
  type PartyContact,
  PaymentInstrumentStatus,
  PaymentIntentStatus,
  type PaymentKind,
  PaymentMethod,
  type PaymentOption,
  PaymentStatus,
  PayoutStatus,
  type PurchaseContractOptions,
  type PurchaseOrderOptions,
  type RecognizeRevenueOptions,
  type RecordPaymentOptions,
  type SalesContractOptions,
  VendorStatus,
} from './types/index.js';
// UI metadata (no Svelte dependency - import ./svelte for components)
export { COMMERCE_MODULE_META, COMMERCE_UI_SLOTS } from './ui.js';
export {
  assertCommerceMoneySchemaCurrent,
  assertTenantMoneyCurrent,
  COMMERCE_DATA_NEEDS_UPGRADE,
  CommerceDataNeedsUpgradeError,
  type CommerceMoneyUpgradeStatus,
  commerceMoneyUpgradeCommand,
  findCommerceMoneyUpgradeNeeds,
  type TenantlessMoneyDocument,
  type TenantMoneyUpgradeNeed,
} from './upgrade/detect.js';
export {
  type CommerceMoneyUpgradeFailure,
  type CommerceMoneyUpgradeResult,
  type UpgradeCommerceMoneyOptions,
  upgradeCommerceMoney,
} from './upgrade/money-v2.js';
export { commerceVendorRecipeSurface } from './vendor-setup.js';
export { commerceVendorSetupForms } from './vendor-setup-forms.js';
