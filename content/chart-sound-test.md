# Chart sound test page

This page tests chart sound on a Markdown page: each chart below has a "Chart sound" switch in its toolbar, and the sound should work the same way it does in the tools.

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
