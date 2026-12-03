# MVIE phase 9: Read exact scatter values without a mouse

The chart draws observations and supports export, but the default in-chat view
did not expose a native expandable table with the exact coordinates. The
same data are now available on the chart through a standard disclosure.
Enter and Space open or close it; the keyboard can also reach the
scrollable region. The table shows the axis labels and original numeric
values, not just rounded axis ticks. It follows the legend's current
visibility and does not rerender or recompute the data through the model.

The chart remains uncluttered with the table closed. No additional search,
tool calls, assets, or third-party scripts are used. The source verifier
is unchanged: if the chart is refused, its table is also absent.
