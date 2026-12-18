This page lets you hear a chart. When you turn on its sound, each value plays as a note, higher for a larger value, and your screen reader reads the value out. There are three charts: a line chart, a bar chart and a pie chart.

We have tested this page in Chrome with the NVDA screen reader. We have not yet tested it with JAWS, so your feedback helps us find what gets in your way.

## Before you start

- Sound is off until you turn it on, and you turn it on for one chart at a time.
- Use speakers or headphones, and check that your browser tab is not muted.
- The notes play through your browser, alongside your screen reader's speech.

## Turn on the sound for a chart

1. Move to the chart's heading. Each chart below has its own heading.
2. Below the heading is a toolbar called "Chart view controls". It has three controls: "Toggle chart width", "Toggle fullscreen mode" and a checkbox called "Chart sound". Check the "Chart sound" checkbox.
3. Press Tab once to move onto the chart. JAWS should read the chart's description, for example "A line chart titled Help desk contacts by month".
4. Press the Right arrow. You should hear a note and the first value, for example "Phone, January, 12" on the line chart.

## Keys you can use on a chart

- Right arrow: move to the next value
- Left arrow: move to the previous value
- Home: move to the first value
- End: move to the last value
- Page Down: move to the next series (the line chart has two, Phone and Email)
- Page Up: move to the previous series
- Spacebar: play the current value again
- Shift + End: play every value from here to the end
- Shift + Home: play every value from here back to the start
- Control: stop playing
- H: open the help, which lists every key
- Tab: leave the chart

## If the arrow keys do not play notes

JAWS normally uses the arrow keys to read the page. On a chart, the arrow keys need to go to the chart instead. The chart is marked as an application, which asks JAWS to pass your keys to it.

If the arrow keys read page text instead of chart values, turn on forms mode while you are on the chart, the same way you would before typing in an edit field. Then try the Right arrow again.

## Using a mouse or a touch screen

When the sound is on, rest the pointer on a point to hear its note. Click or tap a point to hear its note and have the value read out.

## Tell us how it went

Please tell the person who shared this page with you:

- which version of JAWS and which browser you used
- whether you heard a note for each value
- whether JAWS read each value out
- anything that stopped you or slowed you down

## Visits to the help desk

```chart
{
  "type": "line",
  "data": {
    "labels": ["January", "February", "March", "April", "May", "June"],
    "datasets": [
      { "label": "Phone", "data": [12, 19, 14, 22, 17, 25] },
      { "label": "Email", "data": [8, 11, 15, 13, 18, 16] }
    ]
  },
  "options": {
    "responsive": true,
    "plugins": { "title": { "display": true, "text": "Help desk contacts by month" } }
  }
}
```

## Reports fixed by team

```chart
{
  "type": "bar",
  "data": {
    "labels": ["Design", "Library", "Estates", "Teaching", "Research"],
    "datasets": [
      { "label": "Reports fixed", "data": [14, 9, 6, 21, 11] }
    ]
  },
  "options": {
    "responsive": true,
    "plugins": { "title": { "display": true, "text": "Reports fixed by team" } }
  }
}
```

## Where the questions came from

```chart
{
  "type": "pie",
  "data": {
    "labels": ["Students", "Lecturers", "Support staff", "Visitors"],
    "datasets": [
      { "label": "Questions", "data": [40, 30, 20, 10] }
    ]
  },
  "options": {
    "responsive": true,
    "plugins": { "title": { "display": true, "text": "Questions by group" } }
  }
}
```
