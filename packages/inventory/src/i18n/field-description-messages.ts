import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const fieldMessages = defineMessages({
  'inventory.fields.inventorylocation.code.description':
    'A short code for the place stock is kept, for example MAIN.',
  'inventory.fields.inventorylocation.name.description':
    'What you call the place, for example Main warehouse.',
  'inventory.fields.inventorylocation.kind.description':
    'What sort of place it is, for example a warehouse or a shop floor.',
  'inventory.fields.lot.skuid.description':
    'The item this lot is of, if catalogued.',
  'inventory.fields.lot.kind.description':
    'Whether this is a batch (lot) or a single unit (serial).',
  'inventory.fields.lot.lotnumber.description':
    'The batch code, supplier lot or serial number.',
  'inventory.fields.lot.searchkey.description':
    'The number in normal form, used for lookup.',
  'inventory.fields.lot.identitykey.description':
    'Internal identity that keeps lots from being created twice.',
  'inventory.fields.lot.uniquenumber.description':
    'Whether the number must be unique for this item.',
  'inventory.fields.lot.receivedqty.description':
    'How many came in on the receipt.',
  'inventory.fields.lot.unit.description': 'The unit of measure.',
  'inventory.fields.lot.sourcetype.description':
    'What kind of record received this lot.',
  'inventory.fields.lot.sourceid.description':
    'The record that received this lot.',
  'inventory.fields.lot.attributes.description':
    'Anything else worth knowing about this lot, stored as JSON.',
  'inventory.fields.lot.status.description':
    'Where the lot stands: active, quarantined, consumed or void.',
  'inventory.fields.lot.receivedat.description': 'When the lot was received.',
  'inventory.fields.lotcorrection.kind.description': 'What was corrected.',
  'inventory.fields.lotcorrection.field.description':
    'Which attribute changed, if one did.',
  'inventory.fields.lotcorrection.oldvalue.description': 'What it was.',
  'inventory.fields.lotcorrection.newvalue.description': 'What it is now.',
  'inventory.fields.lotcorrection.reason.description': 'Why it was corrected.',
  'inventory.fields.lotcorrection.correctedat.description':
    'When it was corrected.',
  'inventory.fields.lotdocument.role.description':
    'What the document is for, for example certificate.',
  'inventory.fields.lotdocument.attachedat.description':
    'When it was attached.',
  'inventory.fields.lotstocklevel.skuid.description': 'The item the lot is of.',
  'inventory.fields.lotstocklevel.locationid.description':
    'Where the lot is kept.',
  'inventory.fields.lotstocklevel.state.description':
    'The state of this stock: available, allocated, wip, qc_hold or damaged.',
  'inventory.fields.lotstocklevel.qty.description': 'How many are on hand.',
  'inventory.fields.lotusage.consumertype.description':
    'What kind of record used the lot.',
  'inventory.fields.lotusage.consumerid.description':
    'The record that used the lot.',
  'inventory.fields.lotusage.qty.description': 'How much was used.',
  'inventory.fields.lotusage.unit.description': 'The unit of measure.',
  'inventory.fields.lotusage.status.description':
    'Whether the link still stands: active or unlinked.',
  'inventory.fields.lotusage.linkedat.description': 'When the lot was linked.',
  'inventory.fields.lotusage.unlinkreason.description':
    'Why the link was removed.',
  'inventory.fields.lotusage.movementid.description':
    'The stock movement for this use, if any.',
  'inventory.fields.stocklevel.skuid.description': 'The item being counted.',
  'inventory.fields.stocklevel.locationid.description':
    'Where the stock is kept.',
  'inventory.fields.stocklevel.state.description':
    'The state of this stock: available, allocated, wip, qc_hold or damaged.',
  'inventory.fields.stocklevel.qty.description': 'How many are on hand.',
  'inventory.fields.stockmovement.skuid.description': 'The item that moved.',
  'inventory.fields.stockmovement.locationid.description':
    'The place it moved at.',
  'inventory.fields.stockmovement.lotid.description':
    'The lot that moved, when tracked by lot.',
  'inventory.fields.stockmovement.fromstate.description':
    'What it was before, for example available or damaged.',
  'inventory.fields.stockmovement.tostate.description': 'What it became.',
  'inventory.fields.stockmovement.qty.description': 'How many moved.',
  'inventory.fields.stockmovement.reasoncode.description':
    'Why it moved, for example adjustment, sale or return.',
  'inventory.fields.stockmovement.note.description':
    'Anything worth remembering about this movement.',
  'inventory.fields.stockmovement.occurredat.description': 'When it happened.',
  'inventory.display.unknown_item': 'Unknown item',
});
