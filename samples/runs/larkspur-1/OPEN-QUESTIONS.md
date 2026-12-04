Subject: Follow-up questions from our call (2026-12-02)

Thanks for the time on the call. To finish the spec, we need a few answers:

1. Which fields must map from a Shopify order to a NetSuite sales order, and how are items matched between NetSuite and Shopify (SKU or another key)?
2. Do wholesale channel orders come through Shopify, and what is the peak hourly order rate on a peak day?
3. How quickly must a Shopify order appear as a NetSuite sales order, and what availability or uptime is expected for the integration?
4. How should the integration authenticate to Shopify and ShipStation, and who manages the credentials?
5. How should the Ops team be notified of failed orders (email or another channel), who receives the notifications, and should failures be retried automatically? What should happen when an inventory update fails?
6. Does the restriction on storing customer addresses outside Larkspur's systems also cover transient processing, queues, and logs inside the integration platform? Can Legal confirm the exact rule?
7. What budget has the CFO allocated for this project, and is there a cost ceiling for ongoing run costs?
8. Beyond the five-minute inventory sync, what measurable outcomes define success (for example, zero oversold orders or zero manually keyed orders)?

We also heard two different answers on these points; which is right?

- Sam first gave normal daily order volume as about two thousand, then corrected it to about three thousand after the wholesale channel was added. The final position used is about 3,000 per normal day.
