# Evaluation datasets

Place a dataset YAML and its train/validation/test folders under this directory.
The directory is mounted read-only inside the ML container at `/app/datasets`.
For the final metric run, use a genuinely held-out `test` split, separate from
training and tuning. Example YAML is documented in the Module 03 README.
