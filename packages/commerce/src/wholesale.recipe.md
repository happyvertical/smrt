## Overview

Wholesale orders are bulk orders from trade customers. They work like sales
orders, with a list of line items, but are kept in their own list so trade and
retail sales stay apart.

## Tasks

### Take a wholesale order

1. Create a new wholesale order.
2. Pick the **{field:customerId}** placing the order.
3. Check the **{field:currency}**, set the **{field:dueDate}** for payment and save.
4. On the order's page, add its lines and save them. The
   **{field:totalAmount}** is worked out from the lines.

### Track it

1. Update **{field:status}** as the order moves from draft to completed. Add the
   lines first: they cannot be changed once the order is no longer a draft.
2. Use **{field:reference}** for the buyer's own order number.
