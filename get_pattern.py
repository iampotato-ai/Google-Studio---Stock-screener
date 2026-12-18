import inspect
import sys
sys.path.append('.')
from app.utils.technical import classify_technical_pattern
source = inspect.getsource(classify_technical_pattern)
with open('temp_pattern.txt', 'w') as f:
    f.write(source)
