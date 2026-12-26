## Overview

Estimates are price quotes you send before a customer commits. Each one belongs
to a customer, lists its line items and shows how long the price is good for.

## Tasks

### Write an estimate

1. Create a new estimate.
2. Pick the **{field:customerId}** the quote is for.
3. Set **{field:expiryDate}** to the last day the price is good for.
4. Put your conditions in **{field:terms}** and save.
5. On the estimate's page, add its lines and save them. The
   **{field:totalAmount}** is worked out from the lines.

### Follow it up

1. Set **{field:status}** to sent once it goes out. The lines cannot be changed
   after that.
2. Move it to accepted or declined when the customer answers.
3. Once accepted, convert it to an order so the work can be billed; the order keeps the estimate's lines and totals and a link back to the quote.
