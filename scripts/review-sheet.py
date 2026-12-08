"""生成给姑姑核对的 Excel:判成「在售」的那批房源，哪些其实已经成交了。

    python scripts/review-sheet.py                     # 输出到 storage/
    python scripts/review-sheet.py 某个路径.xlsx        # 指定输出位置

老站只在标题前面加【已售】/【Sold】来标记成交，没加的就被当成在售。
年份越早的越可能是「卖掉了但忘了改标题」，所以表里按上架时间倒序排，
越往下越可疑。

姑姑只需要在「还在售吗」那一列选「是 / 否」，其余列是只读参考。
改完把文件发回来，我按它更新数据库。
"""
import io
import json
import os
import sys

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'data', 'legacy', 'properties.json')
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'storage', '在售房源核对表.xlsx')

props = json.load(io.open(SRC, encoding='utf-8'))
live = [p for p in props if p['status'] == '在售']
live.sort(key=lambda p: p.get('published_at') or '', reverse=True)

wb = Workbook()
ws = wb.active
ws.title = '在售房源核对'

GOLD = 'FF9A8763'
INK = 'FF201F1B'

ws['A1'] = '一点 · 在售房源核对表'
ws['A1'].font = Font(size=16, bold=True, color=INK)
ws['A2'] = (f'老站搬过来 237 套房源，其中 {len(live)} 套没有【已售】标记，被当成在售。'
            '请逐条确认是否还在售——越往下上架时间越早，越可能是卖掉之后忘了改标题。')
ws['A2'].font = Font(size=10, color='FF6F6A5E')
ws['A3'] = '只需填「还在售吗」这一列（点单元格会出现下拉）。其余列是参考，不用动。'
ws['A3'].font = Font(size=10, color='FF6F6A5E')

HEAD = ['还在售吗', '上架日期', '地区', '标题', '卧室', '浴室', '土地面积', '价格', '老站链接']
WIDTH = [12, 12, 16, 58, 7, 7, 12, 16, 46]
HEAD_ROW = 5

for i, (h, w) in enumerate(zip(HEAD, WIDTH), start=1):
    c = ws.cell(row=HEAD_ROW, column=i, value=h)
    c.font = Font(bold=True, color='FFFFFFFF')
    c.fill = PatternFill('solid', fgColor=GOLD)
    c.alignment = Alignment(horizontal='center', vertical='center')
    ws.column_dimensions[get_column_letter(i)].width = w

thin = Side(style='thin', color='FFE2DDD2')
box = Border(left=thin, right=thin, top=thin, bottom=thin)

for n, p in enumerate(live):
    r = HEAD_ROW + 1 + n
    values = [
        '',
        p.get('published_at') or '',
        p.get('suburb') or '',
        p['title'],
        p.get('beds') or '',
        p.get('baths') or '',
        p.get('land_area') or '',
        p.get('price_label') or '价格待询',
        p.get('source_url') or ''
    ]
    for i, v in enumerate(values, start=1):
        c = ws.cell(row=r, column=i, value=v)
        c.border = box
        c.alignment = Alignment(vertical='top', wrap_text=(i == 4))
        if i == 1:
            c.fill = PatternFill('solid', fgColor='FFFFF8E8')
    # 2023 年以前上架的标黄：这些最可能已经卖掉了
    if (p.get('published_at') or '9999') < '2023-01-01':
        for i in range(1, len(HEAD) + 1):
            ws.cell(row=r, column=i).fill = PatternFill('solid', fgColor='FFFDF3E3')
        ws.cell(row=r, column=1).fill = PatternFill('solid', fgColor='FFFFF0D0')

last = HEAD_ROW + len(live)
dv = DataValidation(type='list', formula1='"是,否,不确定"', allow_blank=True, showDropDown=False)
dv.prompt = '这套房现在还在售吗？'
dv.promptTitle = '请选择'
ws.add_data_validation(dv)
dv.add(f'A{HEAD_ROW + 1}:A{last}')

ws.freeze_panes = f'A{HEAD_ROW + 1}'
ws.auto_filter.ref = f'A{HEAD_ROW}:{get_column_letter(len(HEAD))}{last}'
ws.row_dimensions[HEAD_ROW].height = 24

os.makedirs(os.path.dirname(OUT), exist_ok=True)
wb.save(OUT)
print('已生成 %s（%d 套待核对，其中 %d 套上架于 2023 年以前）'
      % (OUT, len(live), sum(1 for p in live if (p.get('published_at') or '9999') < '2023-01-01')))
