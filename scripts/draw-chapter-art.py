"""Draw the original, editable SVG collection used by the 23 textbook chapters.

Run with `python scripts/draw-chapter-art.py`. All geometry is authored here;
there are no raster images, external fonts, or network dependencies.
"""
from pathlib import Path
from html import escape
import math

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'src' / 'assets' / 'chapters'
PREVIEW = ROOT / 'artifacts' / 'chapter-illustrations'
INK = '#74816a'
PALE = '#eef0e3'
SAGE = '#dce3cf'
GOLD = '#b8a77c'
PAPER = '#fbfaf2'


def path(d, fill='none', width=1.2, **attrs):
    extra = ' '.join(f'{key.replace("_", "-")}="{value}"' for key, value in attrs.items())
    return f'<path d="{d}" fill="{fill}" stroke-width="{width}" {extra}/>'


def shape(d, fill=PALE, texture='hatch'):
    return path(d, fill) + path(d, f'url(#ART_ID-{texture})', 0, opacity='.55')


def group(body, transform='', **attrs):
    extra = ' '.join(f'{key.replace("_", "-")}="{value}"' for key, value in attrs.items())
    return f'<g transform="{transform}" {extra}>{body}</g>'


def at(body, x, y, scale=1, angle=0):
    return group(body, f'translate({x} {y}) rotate({angle}) scale({scale})')


def ellipse(x, y, rx, ry, fill=PALE, **attrs):
    extra = ' '.join(f'{key.replace("_", "-")}="{value}"' for key, value in attrs.items())
    return f'<ellipse cx="{x}" cy="{y}" rx="{rx}" ry="{ry}" fill="{fill}" {extra}/>'


def circle(x, y, r, fill=PALE, **attrs):
    return ellipse(x, y, r, r, fill, **attrs)


def rect(x, y, w, h, fill=PAPER, rx=4, **attrs):
    extra = ' '.join(f'{key.replace("_", "-")}="{value}"' for key, value in attrs.items())
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" {extra}/>'


def leaf(x, y, angle=0, scale=1):
    return f'<use href="#ART_ID-leaf" transform="translate({x} {y}) rotate({angle}) scale({scale})"/>'


def sprig(x, y, scale=1, angle=0, mirror=False):
    stem = path('M0 0C-21-64 20-144-21-234', width=1.5)
    stem += path('M-1-3C-17-67 18-140-20-229', width=.45)
    for lx, ly, rotation, size in [(-5,-38,-155,.68),(0,-62,-32,.82),(1,-99,-150,.84),(-2,-131,-29,.8),(-10,-163,-149,.72),(-16,-196,-44,.72),(-21,-227,-85,.6)]:
        stem += leaf(lx, ly, rotation, size)
    return group(stem, f'translate({x} {y}) rotate({angle}) scale({-scale if mirror else scale} {scale})')


def wheat(x, y, scale=1, angle=0):
    body = path('M0 0Q12-80 0-168', stroke='#9b956f')
    for i in range(8):
        ly = -54-i*13
        body += shape(f'M5 {ly}Q-21 {ly-3}-16 {ly-23}Q4 {ly-18}5 {ly}Z', '#e6dfc6')
        body += shape(f'M5 {ly-6}Q27 {ly-12}20 {ly-31}Q3 {ly-23}5 {ly-6}Z', '#e9e3cc')
        body += path(f'M-16 {ly-23}l-7-16M20 {ly-31}l5-14', width=.65, stroke='#aca380')
    return at(body, x, y, scale, angle)


def apple(x, y, scale=1, angle=0):
    body = shape('M49 24C29 8 3 24 7 54C10 80 28 94 49 83C70 96 91 74 92 51C93 22 72 10 49 24Z', '#e3e5ce', 'dots')
    body += path('M49 24Q44 12 53 3M20 34C10 48 18 69 26 75M65 81Q78 73 81 59', width=.8)
    body += leaf(51, 13, -21, .48)
    body += path('M35 29Q48 35 58 28', width=.65)
    return at(body, x, y, scale, angle)


def pear(x, y, scale=1, angle=0):
    body = shape('M34 14C18 15 24 38 10 57C-9 85 9 108 35 108C64 110 79 87 63 61C48 42 52 15 34 14Z', '#e4e5ce', 'dots')
    body += path('M34 14Q30 3 39-5M9 72Q4 93 24 100M58 75Q64 89 52 99', width=.8)
    body += leaf(37, 7, -25, .42)
    return at(body, x, y, scale, angle)


def grain_bowl(x, y, scale=1, angle=0):
    body = shape('M3 19Q12 81 73 86Q132 81 143 19Z', '#e3e5d2')
    body += ellipse(73,19,70,23,PAPER)
    for i in range(48):
        gx = 16+(i*23)%114
        gy = 6+(i*11)%23
        body += ellipse(gx,gy,4,1.9,'#d9d6b9',stroke_width='.55',transform=f'rotate({i*27} {gx} {gy})')
    body += path('M19 38Q36 72 67 74M82 75Q118 67 128 38M54 87H92', width=.75)
    return at(body,x,y,scale,angle)


def carrot(x, y, scale=1, angle=0):
    body = shape('M18 7Q33-1 42 12C41 44 17 89 10 104C6 75 0 32 18 7Z', '#e1d9b9')
    body += path('M16 23l13 2M12 42l11 3M12 63l7 1M30 36l8 1M23 76l4 1', width=.75)
    body += leaf(26,8,-125,.54)+leaf(27,7,-86,.63)+leaf(29,7,-44,.58)
    return at(body,x,y,scale,angle)


def broccoli(x, y, scale=1):
    body = shape('M35 41L27 91L53 94L50 43Z', '#d3dfc2')
    body += path('M39 84L41 40M40 63L22 42M43 64L64 41', width=1)
    for cx,cy,rad in [(19,38,19),(30,21,20),(51,20,22),(70,34,20),(53,45,21),(31,47,18)]:
        body += circle(cx,cy,rad,'#d9e2cb')
        for i in range(5):
            a=i*1.3
            body += path(f'M{cx+math.cos(a)*rad*.5:.1f} {cy+math.sin(a)*rad*.5:.1f}q-4-5 1-8', width=.55)
    return at(body,x,y,scale)


def plate(x, y, scale=1):
    body = ellipse(100,90,101,81,PAPER)+ellipse(100,90,88,69,'none')+ellipse(100,90,76,57,'#f2f1e5')
    body += path('M17 115Q27 149 60 158M144 159Q174 147 187 118', width=.7)
    return at(body,x,y,scale)


def open_book(x, y, scale=1, angle=0):
    body = shape('M0 12Q60-10 112 16Q162-8 218 7L224 130Q167 112 113 143Q62 118-6 138Z', '#e4e5d4')
    body += shape('M3 5Q65-12 112 11Q160-12 215 1L217 120Q161 105 113 134Q59 110-3 128Z', PAPER, 'dots')
    body += path('M112 11L113 134M113 143V150M-6 138Q62 121 113 150Q172 119 224 130', width=.9)
    for i in range(8):
        y0=28+i*10
        body += path(f'M14 {y0}Q57 {y0-9}96 {y0+4}M128 {y0+3}Q169 {y0-9}203 {y0-2}', width=.6, opacity='.6')
    return at(body,x,y,scale,angle)


def bottle(x,y,scale=1,angle=0):
    body = rect(22,0,55,21,'#d9dfcb',3)+rect(15,20,69,126,PAPER,11)
    body += rect(16,65,67,50,'#e8ecd9',1)+path('M26 8H73M26 13H73M23 33V58M76 123V132',width=.65)
    body += leaf(43,98,-55,.5)+path('M42 100Q37 91 40 81',width=.8)
    return at(body,x,y,scale,angle)


def clipboard(x,y,scale=1,angle=0):
    body = rect(0,10,138,181,'#dce1ce',8)+rect(7,17,124,166,PAPER,3)+rect(41,0,58,26,'#e0dfcd',5)
    body += path('M57 1Q57-12 70-12Q83-12 83 1M57 13H83', width=1.1)
    for i in range(4):
        ly=49+i*29
        body += rect(22,ly,11,11,'none',1)+path(f'M45 {ly+2}H111M45 {ly+9}H95',width=.7)
        if i<3: body += path(f'M23 {ly+5}l4 4l8-10',stroke='#607b5b')
    return at(body,x,y,scale,angle)


def stethoscope(x,y,scale=1,angle=0):
    body=path('M11 2L8 44Q6 73 35 78Q65 77 63 47L61 3',width=5,stroke='#e1e3d3')
    body+=path('M11 2L8 44Q6 73 35 78Q65 77 63 47L61 3M36 79V115Q35 157 79 156Q111 154 110 119',width=1.7)
    body+=path('M9 2L15-3M59 3L54-3',width=5)
    body+=circle(110,111,17,'#dce2cf')+circle(110,111,12,PAPER)+circle(110,111,5,'#c6d0b6')
    return at(body,x,y,scale,angle)


def stomach(x,y,scale=1,angle=0):
    body=shape('M57 0L56 43C54 73 29 79 19 106C-1 158 31 186 65 176C86 170 97 143 121 144L128 164L143 159C143 131 124 121 107 124C148 86 133 40 103 40C82 40 83 68 75 75C66 68 71 29 73 0Z','#e4e8d6')
    body+=path('M65 7Q59 64 72 85M29 113Q9 151 45 167M91 55Q119 47 122 75M82 148Q99 128 121 133',width=.8)
    for i in range(8): body+=path(f'M{37+i*9} {115-i*4}q-18 28-7 42',width=.6,opacity='.6')
    return at(body,x,y,scale,angle)


def heart(x,y,scale=1,angle=0):
    body=shape('M56 54C27 26 1 58 10 98C18 140 59 185 86 187C112 154 137 112 123 78C117 60 101 55 91 64L86 45L66 44Z','#e0e4d1')
    body+=shape('M56 56L44 23L60 15L76 52M77 55L72 13Q87-5 104 10L114 30L101 38L93 21L88 25L93 65', '#e9e7d8')
    body+=shape('M99 58L124 33L137 43L117 72', '#d3ddc6')
    body+=path('M66 74Q68 114 86 181M66 98L39 111L31 134M69 113L100 127L107 147M76 139L54 150M65 85L99 85L111 103',width=1.4)
    body+=path('M21 76Q9 106 52 153M104 87Q122 113 95 156M51 35L64 63M81 15L84 52',width=.7)
    return at(body,x,y,scale,angle)


def infusion_bag(x,y,scale=1,angle=0,enteral=False):
    body=shape('M11 19Q11 7 23 7H100Q112 7 112 20L117 157Q116 172 103 172H23Q9 172 8 158Z',PAPER,'dots')
    body+=path('M29 7V0Q29-12 59-12Q89-12 89 0V7M17 26H107M15 149H110',width=1)
    body+=shape('M16 65Q64 58 108 67L111 147H14Z','#e1e6cf')
    body+=rect(40,79,44,45,'#f3f4e9',2)+leaf(55,111,-62,.4)
    body+=path('M55 173V192H70V173M62 192V207',width=1.4)
    for i in range(7):body+=path(f'M96 {42+i*14}h{7 if i%2 else 12}',width=.7)
    if not enteral: body+=path('M61 28V62M17 63H109',width=.8)
    return at(body,x,y,scale,angle)


def snowflake(x,y,scale=1):
    body=''
    for i in range(6):
        body+=group(path('M0 0V-31M0-20L-7-26M0-20L7-26',width=1.3),f'rotate({i*60})')
    return at(body,x,y,scale)


def seed_scatter():
    return ''.join(at(ellipse(0,0,6,3,'#dedbc1')+path('M-3 0Q0-2 3 0',width=.5),x,y,1,a) for x,y,a in [(112,365,-25),(145,381,20),(291,375,-10),(318,362,35),(267,387,10)])


def definitions():
    veins=''.join(path(f'M{10+i*5} {-i*.45}q5-8 12 {-12+i*.7}M{10+i*5} {-i*.45}q8 6 15 {10-i*.8}',width=.5) for i in range(10))
    return f'''<defs>
      <pattern id="ART_ID-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><path d="M0 0V5" stroke="{INK}" stroke-width=".65" opacity=".5"/></pattern>
      <pattern id="ART_ID-dots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="2" cy="3" r=".65" fill="{INK}" opacity=".4"/><circle cx="6" cy="7" r=".4" fill="{INK}" opacity=".4"/></pattern>
      <linearGradient id="ART_ID-wash" x2="1" y2="1"><stop stop-color="#f6f5ea"/><stop offset="1" stop-color="#d5dec7"/></linearGradient>
      <g id="ART_ID-leaf" stroke="{INK}" stroke-linejoin="round">
        {shape('M0 0C12-23 43-25 74-7C52-5 41 20 15 9Z','url(#ART_ID-wash)')}
        {path('M0 0Q39-8 74-7',width=.9)}{veins}
      </g>
    </defs>'''


def illustration(chapter_id,title,description,body):
    svg=f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 430" fill="none" role="img" aria-labelledby="ART_ID-title ART_ID-desc">
    <title id="ART_ID-title">{escape(title)} · 知芽章节插画</title><desc id="ART_ID-desc">{escape(description)}</desc>
    {definitions()}<g stroke="{INK}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
    {ellipse(225,389,154,12,'url(#ART_ID-dots)',stroke='none',opacity='.45')}
    {body}{seed_scatter()}</g></svg>'''
    return svg.replace('ART_ID',chapter_id)


def scenes():
    # Each scene has its own main subjects and arrangement; only the engraving
    # vocabulary (leaf veins, hatch, stipple, ink) is shared across the collection.
    result=[]
    def add(chapter_id,title,description,body):
        result.append((chapter_id,title,description,body))

    add('chapter-01','绪论','展开的教材托起新芽，苹果与麦穗象征营养学的起点。',
        wheat(104,339,.87,-18)+sprig(282,263,.81,-12)
        +open_book(98,234,1.03,-5)+apple(74,285,.8,-14)
        +path('M214 244Q204 207 219 174M215 222Q193 205 180 207',width=1.5)
        +leaf(217,191,-45,.69)+leaf(211,215,-149,.58)
        +path('M145 358Q219 342 290 354',width=.7))

    fish=shape('M5 42C40-6 112-7 157 29L195 5L182 43L196 68L155 54C109 84 39 77 5 42Z','#dce2d0')
    fish+=shape('M65 11L91-9L117 12M66 71L94 89L113 71','#d4ddc5')
    fish+=path('M45 20Q65 43 44 66M49 20Q70 45 49 66M8 44L27 49M160 31L172 44L158 53',width=.8)
    fish+=circle(27,36,5,PAPER)+circle(27,36,2,'#677a5f')
    for i in range(10):fish+=path(f'M{65+i*9} {22+abs(i-5)*1.1}q-8 10 0 24',width=.6)
    fish+=shape('M67 43Q91 33 113 45L89 55Z','#cdd8bf')
    tofu=shape('M0 18L74 0L117 23L43 41Z',PAPER,'dots')+shape('M0 18L43 41L42 111L0 88Z','#e9eadb')+shape('M43 41L117 23L116 91L42 111Z','#dce0ca')
    for i in range(16):tofu+=ellipse(52+(i*17)%54,51+(i*13)%40,1.4,1.1,'#aeb89c',stroke='none')
    soy=''.join(circle(250+(i%7)*17+math.sin(i)*4,326+(i//7)*15,6.3,'#e1e5cc',stroke_width='.7')+path(f'M{250+(i%7)*17} {329+(i//7)*15}q4 0 4-4',width=.5) for i in range(31))
    eggs=''.join(ellipse(x,y,31,41,'url(#ART_ID-wash)',transform=f'rotate({a} {x} {y})')+path(f'M{x-16} {y-22}q-15 25 5 48',width=.55) for x,y,a in [(169,314,-24),(219,316,23),(201,361,-46)])
    add('food-nutrients','食物营养成分','鱼、豆腐、鸡蛋、大豆与枝叶，呈现多样的食物营养来源。',
        sprig(306,338,1.1,-8)+sprig(357,338,.83,17,True)
        +at(fish,34,232,.9,-8)+at(tofu,226,236,.93)+eggs+soy)

    add('chapter-03','食物营养价值与膳食结构','谷物、蔬菜、果实与餐盘组成多样而均衡的膳食静物。',
        wheat(101,333,1,-20)+wheat(118,327,.86,-5)+sprig(337,316,.8,18)
        +plate(101,176,1.12)+broccoli(224,216,.7)+carrot(160,231,.69,27)
        +grain_bowl(115,296,.78)+apple(265,300,.68,8)
        +path('M89 207L68 338M79 203L58 336M347 207L359 340M354 206L365 339',width=1.5))

    intestine=shape('M1 10Q2-2 18 0H103Q122 0 121 17V78Q121 98 100 97H23Q3 98 3 82Z',PAPER,'dots')
    intestine+=path('M20 18H99Q108 18 106 27Q105 35 95 35H30Q17 35 18 45Q18 54 31 54H97Q109 54 108 64Q107 75 95 75H32Q21 75 22 84M18 5V21M104 78V97',width=4,stroke='#ccd7bd')
    intestine+=path('M20 18H99Q108 18 106 27Q105 35 95 35H30Q17 35 18 45Q18 54 31 54H97Q109 54 108 64Q107 75 95 75H32Q21 75 22 84',width=.85)
    clock=circle(0,0,37,PAPER)+circle(0,0,30,'none')+path('M0-22V0L17 9',width=1.3)
    for i in range(12):clock+=group(path('M0-26V-29',width=.7),f'rotate({i*30})')
    add('chapter-04','营养代谢概述','胃与肠道的柔和轮廓、谷穗和时钟，呼应消化吸收与代谢节律。',
        sprig(335,352,.98,13)+wheat(101,353,.7,-16)
        +stomach(153,98,1.02,-7)+at(intestine,150,277,1.08)
        +at(clock,108,176,.85,-12)+circle(325,109,14,'#e6dfc3',stroke='#b4a47b')
        +path('M325 87V80M325 137V131M303 109H296M354 109H347',width=.8,stroke=GOLD))

    tin=ellipse(66,12,64,17,PAPER)+rect(2,12,128,116,'#e5e7d4',2)+ellipse(66,128,64,17,'#d5ddc5')
    tin+=ellipse(66,12,64,17,PAPER)+ellipse(66,12,54,11,'url(#ART_ID-dots)')+rect(3,52,126,48,PAPER,0)
    tin+=path('M15 30V112M118 29V111M39 69H92M48 81H82',width=.8)+leaf(61,90,-45,.38)
    scoop=shape('M0 8Q19-5 41 6L47 29Q22 41 1 26Z','#e9e6d5')+ellipse(22,7,21,9,'url(#ART_ID-dots)')+path('M44 19L103 0L106 9L46 30',fill='#e3dfc9')
    add('chapter-05','特殊食品与营养制剂','营养粉罐、植物标记瓶与量勺，辅以麦穗和发芽种子。',
        sprig(314,327,.87,10)+wheat(102,328,.81,-17)
        +at(tin,188,218,1.12)+bottle(104,219,.88,-12)+at(scoop,237,340,.9,7)
        +circle(140,359,6,'#dce2c9')+circle(160,362,5,'#e2e6d0'))

    add('chapter-06','临床营养诊断','评估记录板、听诊器和苹果，围绕临床营养筛查与评估。',
        sprig(315,348,1.05,9)+clipboard(116,146,1.05,-10)
        +stethoscope(246,215,.85,13)+apple(97,310,.72,-14)
        +path('M132 346Q203 363 249 345M142 354Q202 368 238 354',width=.65))

    microscope=shape('M35 2H57L64 50L45 57L26 13Z','#d9dfca')
    microscope+=shape('M60 41Q115 65 108 124Q103 156 70 161H37V140H65Q89 133 89 109Q88 79 57 68Z','#dbe3cd')
    microscope+=shape('M22 91H85V103H18Z','#e7e7d7')+shape('M44 104L38 157L13 165V180H119L116 164L71 155L69 104Z','#e3e7d4')
    microscope+=path('M22 172H108M42 149L49 111M36 8L49 42',width=.8)+circle(80,76,11,'#ccd8bd')+circle(80,76,5,PAPER)
    tubes=''
    for i in range(3):
        tube=rect(0,0,19,91,PAPER,9)+shape('M1 42H18V79Q17 91 9 91Q1 91 1 79Z','#dde4cd','dots')+path('M-2 0H22M5 10V34',width=.7)
        tubes+=at(tube,i*27,0,1,0)
    tubes+=shape('M-9 57H86V69H-9ZM-4 69H5V106H-4ZM72 69H81V106H72Z','#e3e0ca')
    add('chapter-07','实验营养诊断','显微镜、样本试管与刻度尺，呈现实验检测和人体测量。',
        sprig(341,348,.92,11)+at(microscope,91,175,1.05,-9)+at(tubes,249,259,.95)
        +at(rect(0,0,182,18,'#e5dfc7',2)+''.join(path(f'M{10+i*9} 1v{10 if i%5==0 else 6}',width=.7) for i in range(19)),112,361,1,-5))

    scroll=shape('M15 5H167Q182 5 180 23L169 153Q167 174 148 174H0Q19 170 20 154L30 30H15Q1 30 1 18Q1 5 15 5Z',PAPER,'dots')
    scroll+=path('M15 5Q29 5 30 19L30 30M5 156H144Q157 159 151 171M51 46H144M49 60H130M46 93H139M44 107H120M42 121H132',width=.8)
    scroll+=leaf(82,149,-52,.48)+path('M60 79h12M66 73v12',stroke=GOLD)
    add('chapter-08','临床营养治疗通则','营养处方卷页、小餐盘与橄榄色枝叶，象征有依据的治疗计划。',
        sprig(319,347,1.03,7)+at(scroll,101,151,1.12,-7)
        +plate(229,299,.54)+apple(267,308,.43)+path('M227 310L216 369M223 308L211 369',width=1.2))

    spoon=ellipse(0,0,14,25,'#e3e3cf')+shape('M-3 22H3L6 111Q4 121 0 121Q-5 121-6 111Z','#e1dfcc')+path('M-8-12Q-13 2-6 13',width=.7)
    tray=shape('M13 0H230Q246 0 246 15V108Q246 122 230 122H13Q0 122 0 108V15Q0 0 13 0Z','#e5e6d5')+rect(8,8,230,105,PAPER,10)
    add('chapter-09','膳食营养治疗','托盘中的谷物碗、蔬菜与汤匙，描绘日常治疗膳食。',
        sprig(328,313,.75,19)+at(tray,90,241,1,-7)+grain_bowl(103,255,.91)
        +broccoli(251,234,.64)+carrot(250,306,.56,-40)+at(spoon,325,240,.82,5)
        +wheat(103,256,.72,-26))

    add('chapter-10','肠内营养','喂养袋与柔和的胃部轮廓以连续软管相连，配以细叶枝条。',
        sprig(330,361,1.06,12)+infusion_bag(90,101,1.04,-7,True)
        +stomach(239,223,.76,7)
        +path('M166 309C166 353 203 360 215 323C224 290 204 273 220 256L257 241',width=5,stroke='#e5e8d8')
        +path('M166 309C166 353 203 360 215 323C224 290 204 273 220 256L257 241',width=1)
        +rect(160,305,13,17,'#d4dcc5',3))

    stand=path('M111 376V69Q110 51 134 51H211M111 363L67 385M111 363L156 385M154 52V76',width=2.3)
    stand+=circle(66,385,4,'#a6b297')+circle(157,385,4,'#a6b297')+rect(107,234,9,31,'#cfdac0',2)
    drip=rect(0,0,18,40,PAPER,7)+path('M9 4C3 13 3 17 9 18C15 17 14 12 9 4Z',fill='#c7d5b7')
    add('chapter-11','肠外营养','输液支架、双腔营养袋与滴注管路，以植物枝条柔化医疗器物。',
        sprig(328,371,1.08,13)+stand+infusion_bag(143,87,1,0)
        +at(drip,197,286,1)+path('M206 262V286M206 326V348Q206 379 254 376H300',width=1.4)
        +path('M294 371H321V380H294',fill='#d7dfc8'))

    capsule=shape('M0 26Q0 0 26 0H86Q112 0 112 26Q112 52 86 52H26Q0 52 0 26Z',PAPER,'dots')
    capsule+=shape('M56 0H86Q112 0 112 26Q112 52 86 52H56Z','#cfdbc0')+path('M56 1V51M12 16Q12 8 28 8',width=.8)
    molecule=path('M0 0L36-21L72 0V42L36 63L0 42ZM72 0L104-18M72 42L108 60',width=1.1)
    molecule+=''.join(circle(x,y,5,'#d4ddc5') for x,y in [(0,0),(36,-21),(72,0),(72,42),(36,63),(0,42),(105,-18),(108,60)])
    add('chapter-12','临床营养相关治疗','胶囊、分子结构与发芽种子组成安静的医学静物。',
        sprig(301,354,1.11,-12)+at(molecule,100,167,1.1,-14)
        +at(capsule,122,300,1.32,-22)+at(capsule,230,284,.92,25)
        +leaf(165,341,-119,.65)+circle(267,358,11,'#e0e5cd')+circle(284,368,9,'#d0dbbd'))

    mother=shape('M63 5C29 2 19 27 24 48C29 65 41 76 41 95C12 119 6 154 9 204L118 214C121 176 106 154 89 142C108 137 105 113 94 109C82 104 77 96 77 83C101 77 107 53 97 29C91 14 80 6 63 5Z','#e6e8d6')
    mother+=path('M32 23Q57 7 81 27Q94 40 94 54L104 65L92 70L88 83M40 95Q57 113 74 111M40 121Q26 149 32 184M53 148Q70 132 91 145',width=.9)
    baby=shape('M69 132Q62 110 82 102Q101 97 107 113Q111 126 99 132L120 160Q94 180 66 155Z',PAPER,'dots')
    baby+=path('M74 116Q82 110 91 115M79 122l5 1M52 153Q66 174 100 158Q119 149 121 165M30 193Q72 208 109 200',width=.8)
    add('chapter-13','特殊人群的营养管理','母亲怀抱婴儿的柔和轮廓、燕麦与梨，呼应不同人群的照护。',
        sprig(321,355,.98,10)+wheat(101,343,.88,-12)
        +at(mother+baby,154,132,1.1,-4)+pear(88,295,.64,-13))

    mountains=shape('M44 250L137 105L188 187L242 86L356 260Z','#e2e6d6')
    mountains+=shape('M101 161L137 105L167 153L145 144L132 162L121 148Z',PAPER,'dots')
    mountains+=shape('M212 135L242 86L275 137L255 129L241 146L229 129Z',PAPER,'dots')
    mountains+=path('M242 107L277 208M137 122L110 226M73 267Q139 251 203 268T365 270',width=.65)
    flask=rect(17,0,43,14,'#d4ddc4',3)+shape('M18 14H59V36Q76 39 77 57V140Q77 152 64 152H14Q1 152 1 140V57Q2 40 18 36Z',PAPER)
    flask+=rect(7,75,64,53,'#e4e8d6',8)+path('M12 55V69M13 137H63',width=.8)+leaf(30,111,-50,.42)
    add('chapter-14','特殊环境人员的营养管理','高山、日光、雪晶与保温水壶，搭配谷穗描绘特殊环境。',
        mountains+circle(319,105,26,'#e6ddbd',stroke='#b5a477')
        +snowflake(92,115,.9)+wheat(102,365,.8,-18)+at(flask,253,224,.95,5)
        +path('M75 323Q123 306 175 323M116 339Q180 319 232 336',width=.7))

    profile=path('M104 12C54-5 13 26 14 67C15 94 35 110 36 131L30 159L8 191M104 12Q141 28 131 63L144 85L130 91L128 107Q111 121 99 113L97 142Q108 169 130 183',width=1.6)
    profile+=path('M119 65l7 2M124 95l-10-1M105 118Q89 115 82 103M86 124Q68 159 71 193',width=.8)
    profile+=path('M97 119Q93 150 98 173',width=4,stroke='#dae2cc')
    ginger=shape('M4 30Q-9 13 9 7L24 16L32 1Q45-3 48 10L43 27L60 22Q75 25 71 38L48 46L51 63Q40 77 29 62L28 47L13 51Q0 48 4 30Z','#e7dfc5')
    ginger+=path('M15 19l-2 14M30 28l10 7M37 49l7 10M51 31l9 6',width=.8)
    add('chapter-15','营养影响症状','口腔与吞咽侧影、汤匙和姜根，围绕进食体验与症状照护。',
        sprig(316,351,.93,12)+at(profile,132,104,1.14,-4)
        +at(spoon,288,259,.78,25)+at(ginger,108,316,.9,-10)
        +leaf(180,350,-102,.58)+leaf(175,350,-24,.47))

    balance=path('M222 127V332M152 338H293M174 347H273M118 170L324 143',width=2)
    balance+=circle(222,157,9,'#d5dec6')+shape('M212 330L221 183L232 330Z','#dee3ce')
    for x,y in [(126,173),(314,147)]:
        balance+=path(f'M{x} {y}l-43 91M{x} {y}l43 91',width=.8)
        balance+=shape(f'M{x-47} {y+89}Q{x} {y+136} {x+47} {y+89}Z','#e5e7d4')
        balance+=ellipse(x,y+89,47,10,PAPER)
    tape=shape('M0 0Q59 18 120 0V20Q60 38 0 20Z','#e7e0c7')
    tape+=''.join(path(f'M{8+i*8} 6v{12 if i%5==0 else 7}',width=.6) for i in range(14))
    add('chapter-16','营养紊乱','天平两端的苹果与梨、卷曲量尺及枝叶，表现营养平衡与身体测量。',
        sprig(348,353,.92,8)+balance+apple(91,207,.65,-12)+pear(291,168,.57,7)
        +at(tape,134,353,1.1,-6))

    hourglass=shape('M0 0H88V16Q84 58 51 76Q84 99 88 143V159H0V144Q4 99 36 77Q4 58 0 16Z',PAPER,'dots')
    hourglass+=shape('M13 19Q18 51 44 67Q70 51 75 19Z','#e6dfc2')+shape('M12 142Q27 126 44 95Q60 127 77 142Z','#e0d6b5')
    hourglass+=path('M-6 0H94V9H-6ZM-6 150H94V159H-6Z',fill='#d7dec6')+path('M44 73V103M8 18Q11 55 32 72M56 84Q79 107 81 138',width=.7)
    cane=path('M0 0Q-2-19 15-19Q31-19 30-3L25 140',width=6,stroke='#d4d9bf')+path('M0 0Q-2-19 15-19Q31-19 30-3L25 140',width=.85)+path('M20 140H30',width=3)
    boot=shape('M0 0H36L40 28Q70 25 76 47Q79 63 62 65H3Q-9 62-8 50L-4 31Z','#e1e6d1')+path('M2 10H35M-6 50Q31 57 76 48M14 27L34 29M15 35L37 37',width=.75)
    add('chapter-17','特殊生理阶段重要疾病的营养治疗','沙漏、婴儿鞋与手杖，在幼芽到花叶的围合中呼应生命阶段。',
        sprig(320,362,1.1,10)+at(hourglass,164,164,1.05,-8)
        +at(boot,91,314,.88,-12)+at(cane,294,222,.9,9)
        +leaf(126,297,-117,.62)+leaf(123,292,-45,.45))

    bandage=shape('M27 0H162Q189 0 189 27Q189 54 162 54H27Q0 54 0 27Q0 0 27 0Z','#e8e2cb','dots')+rect(65,6,62,42,'#f4f1e3',3)
    bandage+=''.join(path(f'M{70+i*8} 10v34M69 {13+i*5}h54',width=.5,opacity='.65') for i in range(7))
    forceps=path('M18 0L43 153M28 0L43 153M43 153L31 184M43 153L55 184',width=2)+ellipse(16,0,9,15,'none')+ellipse(30,0,9,15,'none')+circle(42,144,3,PAPER)
    gauze=shape('M0 5L110 0L121 91L10 102Z',PAPER)
    for i in range(13):gauze+=path(f'M{8+i*8} 9l8 82M9 {12+i*6}l104-6',width=.45,opacity='.55')
    add('chapter-18','手术、创伤及危重症患者的营养治疗','纱布、敷贴与外科器械，配合嫩叶呈现恢复与照护。',
        sprig(321,360,1.1,9)+at(forceps,126,162,1.05,-21)
        +at(gauze,147,272,1.17,-9)+at(bandage,109,312,1,15))

    kidney=shape('M45 1C9-3-8 34 3 61C18 96 58 100 68 72C74 51 47 59 45 42C43 26 65 27 62 13Q58 2 45 1Z','#d6dfc7')
    kidney+=path('M45 12C20 3 7 35 18 59Q30 81 52 73M44 34L28 31M45 44L24 45M47 53L33 60',width=.75)
    add('chapter-19','慢性疾病的营养治疗','心脏、肾脏的装饰性轮廓与谷物碗、叶枝，呼应长期营养照护。',
        sprig(328,365,1.15,7)+heart(136,142,1.1,-11)
        +at(kidney,281,284,.85,16)+grain_bowl(91,323,.76)
        +wheat(86,300,.72,-19))

    meter=rect(0,0,82,132,'#dce3cd',13)+rect(8,12,66,53,PAPER,4)+rect(23,76,35,23,'#eef0e3',5)+path('M18 118H65M28 133V152H55V133',fill='#e9e6d4')
    meter+=path('M27 45H39V27H28V45ZM50 27V46M59 40H67',width=1.2)
    pancreas=shape('M0 34Q4 11 28 16Q44-4 60 13Q78-3 92 13Q112 1 123 22L150 26Q163 40 146 52L111 57Q91 74 77 61Q58 75 41 62Q19 75 7 56Z','#e6e0c6')
    pancreas+=path('M13 41Q79 33 148 36M31 26L33 39L26 55M60 18L62 38L53 57M95 18L92 37L99 54M120 29L114 38',width=.8)
    add('chapter-20','内分泌代谢性疾病的营养治疗','血糖仪、胰腺轮廓与梨，围绕内分泌代谢与日常管理。',
        sprig(324,357,1.08,9)+at(meter,112,193,1.02,-11)
        +at(pancreas,181,288,1,-15)+pear(268,167,.66,12)
        +at(path('M0 0L20-12L40 0V24L20 36L0 24Z',width=.9),130,132,.8,-9))

    shield=shape('M0 22Q48 19 93 0Q137 20 185 22V112Q184 183 93 222Q1 182 0 112Z','#e0e6d2')
    shield+=path('M13 34Q57 29 93 14Q131 29 172 34V110Q171 171 93 207Q14 170 13 110Z',width=.8)
    antibody=path('M0 0L0 68M0 0L-33-35M0 0L33-35M-33-35L-34-54M-33-35L-52-39M33-35L34-54M33-35L52-39',width=6,stroke='#c4d2b4')
    antibody+=path('M0 0L0 68M0 0L-33-35M0 0L33-35M-33-35L-34-54M-33-35L-52-39M33-35L34-54M33-35L52-39',width=.9)
    microbes=''
    for x,y,r in [(110,168,16),(324,194,12),(306,100,9)]:
        microbes+=circle(x,y,r,'#edf0e2')
        for i in range(8):microbes+=at(path(f'M0 {-r-1}v-5',width=.8),x,y,1,i*45)
    add('chapter-21','感染性疾病的营养治疗','盾形与抗体式枝杈、轻描的微生物轮廓和新叶，象征防护与支持。',
        sprig(328,368,1.07,10)+microbes+at(shield,130,132,1,-4)
        +at(antibody,231,245,.86,-4)+wheat(112,354,.61,-24))

    brain=shape('M91 2Q63-10 48 13Q22 12 20 39Q-2 50 8 75Q-5 100 15 116Q13 141 41 146Q51 168 76 157Q92 173 108 158Q133 166 145 145Q174 148 177 120Q197 103 184 80Q194 51 173 38Q166 8 141 13Q120-8 101 7Z','#dfe5d1')
    brain+=path('M99 10Q87 30 97 49Q88 68 97 87Q89 107 100 127L98 157M50 17Q34 37 50 50Q25 56 29 76Q48 85 59 67Q80 61 78 41M20 43Q46 35 53 56M15 90Q36 90 42 107Q65 117 73 99Q76 84 64 78M43 146Q37 124 60 126Q78 123 78 141M140 17Q159 31 143 49Q119 49 121 29M176 44Q145 35 141 61Q119 63 122 83M179 84Q159 72 146 92Q125 101 122 118M169 121Q148 109 139 130Q119 128 118 149',width=1.05)
    brain+=shape('M90 159L96 186L116 190L109 155Z','#d5dfc5')
    neuron=path('M0 0L-22-18L-38-17M-22-18L-23-35M0 0L23-14L41-12M23-14L32-31M0 0L-18 23L-34 28M-18 23L-12 39M0 0Q19 38 5 73Q-9 98 8 122M8 122L-9 139M8 122L25 138',width=1.1)+circle(0,0,9,'#d0ddbf')+circle(0,0,3,'#8d9f7d')
    add('chapter-22','神经、精神心理疾病的营养治疗','脑部与神经细胞的细线轮廓，搭配舒展的植物叶片。',
        sprig(337,367,1.1,12)+at(brain,125,134,1,-6)
        +at(neuron,112,276,.7,-18)+leaf(222,363,-55,.72)
        +path('M224 362Q240 336 266 329',width=.7))

    house=shape('M0 91L111 0L223 91L208 110L194 99V215H28V99L13 110Z','#e8e8d8')
    house+=shape('M28 99L111 30L194 99V215H28Z',PAPER,'dots')
    house+=rect(88,137,45,78,'#dbe3cc',2)+rect(54,104,36,34,'#e2e9d5',2)+rect(136,104,36,34,'#e2e9d5',2)
    house+=path('M72 105V137M55 121H89M154 105V137M137 121H171M29 215H194M177 53V22H194V67',width=.9)+circle(122,179,2,'#839574')
    hands=shape('M0 36Q28 16 55 24L94 36Q106 49 90 54L51 47L79 64L128 57Q145 52 149 64L107 90Q89 96 67 88L21 69Z','#e4e2cd')
    hands+=path('M51 47L34 44M65 76Q88 84 107 77',width=.8)
    add('chapter-23','延续营养管理','家屋、托举谷物碗的手与庭园枝叶，描绘从医院走向家庭的营养照护。',
        sprig(331,369,1.07,15)+at(house,100,106,1,-3)
        +at(hands,99,301,1,-10)+grain_bowl(162,300,.7)
        +apple(296,324,.51,11)+wheat(91,352,.63,-18))
    return result


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    PREVIEW.mkdir(parents=True, exist_ok=True)
    gallery=[]
    index=[]
    for number,(chapter_id,title,description,body) in enumerate(scenes(),1):
        svg=illustration(chapter_id,title,description,body)
        (OUTPUT/f'{chapter_id}.svg').write_text(svg,encoding='utf-8')
        gallery.append(f'<article>{svg}<div><span>{number:02d}</span><h2>{escape(title)}</h2></div><p>{escape(description)}</p></article>')
        index.append(f'| {number:02d} | {title} | [{chapter_id}.svg](../../src/assets/chapters/{chapter_id}.svg) | {description} |')
    html='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>知芽 · 二十三章插画集</title><style>
    *{box-sizing:border-box}body{margin:0;padding:40px;background:#fcfbf7;color:#234436;font:14px/1.7 'Microsoft YaHei',sans-serif}header{max-width:1560px;margin:0 auto 28px;border-bottom:1px solid #e4e4d6;padding-bottom:20px}header span{color:#a18c57;letter-spacing:4px}h1{font:600 34px/1.5 'Source Han Serif SC VF',SimSun,serif;letter-spacing:3px;margin:10px 0 5px}header p{color:#7c846e;margin:0}main{max-width:1560px;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:18px;margin:auto}article{min-width:0;background:#fffef8;border:1px solid #e3e5d6;border-radius:8px;padding:16px}article svg{display:block;width:100%;height:220px}article div{display:flex;gap:12px;align-items:baseline;border-top:1px solid #ececde;padding-top:13px}article span{font:22px Georgia,serif;color:#b4a476}h2{font:600 17px/1.6 'Source Han Serif SC VF',SimSun,serif;margin:0}article p{font-size:12px;color:#79836c;margin:9px 0 0}@media(max-width:1000px){main{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:600px){body{padding:20px}main{grid-template-columns:repeat(2,minmax(0,1fr))}article{padding:10px}article svg{height:155px}h2{font-size:15px}}
    </style><header><span>MINDSPROUT · BOTANICAL COLLECTION</span><h1>一章一景 · 营养与生命</h1><p>23 幅原创 SVG 线描插画 · 植物版画笔触 · 食材与医学主题</p></header><main>'''+''.join(gallery)+'</main></html>'
    (PREVIEW/'index.html').write_text(html,encoding='utf-8')
    (PREVIEW/'README.md').write_text('# 知芽 · 章节插画\n\n运行 `python scripts/draw-chapter-art.py` 可重绘全部 SVG 和预览集。全部图形由路径、植物叶脉、排线与点描绘制，采用统一的鼠尾草绿与淡金配色。\n\n| 章节 | 章名 | SVG 原文件 | 画面主题 |\n|---|---|---|---|\n'+'\n'.join(index)+'\n',encoding='utf-8')
    print(f'Drew {len(gallery)} chapter SVGs into {OUTPUT}')


if __name__ == '__main__':
    main()
