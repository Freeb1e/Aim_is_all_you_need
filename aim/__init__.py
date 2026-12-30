"""Local CS2 demo analysis. No connection to a running game."""

import os

for _key, _limit in {
    "RAYON_NUM_THREADS": 3,
    "POLARS_MAX_THREADS": 3,
    "OMP_NUM_THREADS": 2,
    "OPENBLAS_NUM_THREADS": 1,
    "MKL_NUM_THREADS": 1,
}.items():
    os.environ.setdefault(_key, str(_limit))
