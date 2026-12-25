## Overview

Inventory keeps count of how many of each product you have. Each count is a
stock level: an item, the place it is kept and how many are on hand. Stock can
sit in more than one place, and every change is recorded as a stock movement so
there is a trail.

## Tasks

### Set up the first stock location

1. Enter a short name for the place you keep stock.
2. Confirm the setup action. Inventory creates the first location and assigns
   its code. A sole active location with that same name can be reused.
3. Use that location when you configure stock operations. If several locations
   already exist, choose an existing location in the configuration instead.

### Receive the stock you count

1. Select the existing item and location.
2. Record the quantity received and its effective date. The receipt adds to available stock and records a movement.

Labour, a service or a fee has no stock to receive. If stock counting is
turned off on a product, Inventory refuses to receive, count or issue it and
says so. Turn counting on for the product if you do keep stock of it.

### Correct a count

1. Find the stock level for the item and location.
2. Post the difference between the recorded and counted quantities. Include a reason for the movement.

### Keep stock in more than one place

1. Add a location with a **{field:code}** and a **{field:name}**, and say what
   sort it is in **{field:kind}**.
2. Receive or transfer stock to the location and inspect the resulting stock level.
