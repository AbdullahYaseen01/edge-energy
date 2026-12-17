# Gold set

One JSON file per labeled document (format in `../run.py`). Put the source PDF next to it and set `"file"`.

Files with `"synthetic": true` are smoke tests for the scorer, run only with `--provider mock`. They are not evidence of
accuracy. The real gate needs at least 50 labeled real documents across the main types; reviewer decisions in the Review
Queue are exported here with `python -m agents export-gold` once enough exist.
