Subject: Follow-up questions from our call (2026-12-09)

Thanks for the time on the call. To finish the spec, we need a few answers:

1. Which order fields (customer, line items, taxes, shipping, discounts, payment) must be mapped from Shopify to the NetSuite sales order?
2. How many SKUs are there, and how many inventory changes happen in NetSuite per hour at peak? Is the 8,000-order peak Shopify-only, now that wholesale comes by EDI?
3. What uptime or availability is expected for the integration?
4. How should the integration authenticate to Shopify and ShipStation, and where should credentials and tokens be stored?
5. For phase two, what EDI document formats and transport do the two wholesale partners use, and what daily order volume do they send?

We also heard two different answers on these points; which is right?

- Normal daily order volume was first given as about 2,000, then corrected to about 3,000 after the wholesale channel was added.
- Call 1 put normal volume at about 3,000 including the wholesale channel. Call 2 clarified that wholesale orders arrive by EDI, not through Shopify, and that Shopify alone is about 2,500 orders on a normal day. The final position (2,500) is used in R-VOL-1, and former assumption A-2 is removed.
