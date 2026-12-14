#!/bin/zsh
cd -- "$(dirname -- "$0")" || exit 1
python_bin=/Library/Frameworks/Python.framework/Versions/3.11/bin/python3
if [[ ! -x "$python_bin" ]]; then
    python_bin=$(command -v python3)
fi
if [[ -z "$python_bin" ]]; then
    print 'Для запуска нужен Python 3.10 или новее.'
    read -r '?Нажмите Enter, чтобы закрыть окно.'
    exit 1
fi
"$python_bin" app.py --port 0 --open
if (( $? != 0 )); then
    read -r '?Нажмите Enter, чтобы закрыть окно.'
fi
