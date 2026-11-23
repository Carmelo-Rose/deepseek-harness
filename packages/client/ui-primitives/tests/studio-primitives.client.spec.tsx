// @vitest-environment jsdom
/** Shared media-studio composer primitives: style card, asset slots, style modal, and control bar. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  StudioControlBar,
  StudioControlButton,
  StudioModeSwitcher,
  StudioSlotCard,
  StudioStyleCard,
  StylePickerModal,
} from '../src/index.ts'

afterEach(cleanup)

describe('StudioStyleCard', () => {
  it('renders thumbnail or fallback artwork and opens the style picker from both triggers', () => {
    const onClick = vi.fn()
    const { rerender } = render(
      <StudioStyleCard
        title="产品白底图"
        changeLabel="更换风格"
        thumbnailSrc="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>"
        onClick={onClick}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '更换风格：产品白底图' }))
    fireEvent.click(document.querySelector('[data-studio-style-swap]') as HTMLButtonElement)
    expect(onClick).toHaveBeenCalledTimes(2)

    rerender(
      <StudioStyleCard
        title="口播推荐种草视频"
        changeLabel="更换风格"
        disabled
        onClick={onClick}
      />,
    )
    expect((screen.getByRole('button', { name: '更换风格：口播推荐种草视频' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('StudioSlotCard', () => {
  it('supports every slot glyph kind, file picking, drag-and-drop, and removal', () => {
    const onSelectFiles = vi.fn()
    const onRemove = vi.fn()
    const { rerender, container } = render(
      <StudioSlotCard
        label="商品"
        removeLabel="移除商品"
        kind="product"
        onSelectFiles={onSelectFiles}
        onRemove={onRemove}
      />,
    )
    const empty = screen.getByRole('button', { name: '商品' })
    fireEvent.click(empty)

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const sample = new File(['img'], 'shoe.png', { type: 'image/png' })
    const second = new File(['img2'], 'bag.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [] } })
    expect(onSelectFiles).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { files: [sample, second] } })
    expect(onSelectFiles).toHaveBeenLastCalledWith([sample])

    fireEvent.dragOver(empty, { dataTransfer: { files: [sample] } })
    expect(empty.hasAttribute('data-dragging')).toBe(true)
    act(() => {
      empty.dispatchEvent(new MouseEvent('dragleave', { bubbles: true, relatedTarget: empty.firstElementChild }))
    })
    expect(empty.hasAttribute('data-dragging')).toBe(true)
    fireEvent.dragLeave(empty, { relatedTarget: document.body })
    expect(empty.hasAttribute('data-dragging')).toBe(false)
    fireEvent.drop(empty, { dataTransfer: { files: [] } })
    fireEvent.drop(empty, { dataTransfer: { files: [sample, second] } })
    expect(onSelectFiles).toHaveBeenLastCalledWith([sample])

    for (const kind of ['character', 'design', 'video', 'scene', 'add'] as const) {
      rerender(
        <StudioSlotCard
          label="角色"
          removeLabel="移除角色"
          kind={kind}
          multiple={kind === 'add'}
          onSelectFiles={onSelectFiles}
        />,
      )
    }
    const multiInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(multiInput, { target: { files: [sample, second] } })
    expect(onSelectFiles).toHaveBeenLastCalledWith([sample, second])
    fireEvent.drop(screen.getByRole('button', { name: '角色' }), {
      dataTransfer: { files: [sample, second] },
    })
    expect(onSelectFiles).toHaveBeenLastCalledWith([sample, second])

    rerender(
      <StudioSlotCard
        label="商品"
        removeLabel="移除商品"
        kind="product"
        previewUrl="blob:product-1"
        onSelectFiles={onSelectFiles}
        onRemove={onRemove}
      />,
    )
    expect(screen.getByAltText('商品')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '移除商品' }))
    expect(onRemove).toHaveBeenCalledOnce()

    rerender(
      <StudioSlotCard
        label="参考视频"
        removeLabel="移除视频"
        kind="video"
        fileName="demo.mp4"
        disabled
        onSelectFiles={onSelectFiles}
        onRemove={onRemove}
      />,
    )
    expect(screen.getByText('demo.mp4')).toBeTruthy()
    fireEvent.dragOver(screen.getByText('demo.mp4'), { dataTransfer: { files: [sample] } })
    fireEvent.drop(screen.getByText('demo.mp4'), { dataTransfer: { files: [sample] } })
    expect(onSelectFiles).toHaveBeenCalledTimes(4)
  })
})

describe('StylePickerModal', () => {
  it('filters categories, handles empty categories, and selects on click', () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()
    const { rerender } = render(
      <StylePickerModal
        open
        title="选择风格"
        closeLabel="关闭"
        categoriesLabel="风格分类"
        categories={[
          { id: 'all', label: '全部' },
          { id: 'talking', label: '种草口播' },
          { id: 'saved', label: '我的模板' },
        ]}
        items={[
          { id: 's1', title: '口播推荐种草视频', category: 'talking', badge: '热门', thumbnailSrc: 'data:image/svg+xml,<svg/>' },
          { id: 's2', title: '产品360度展示视频', category: 'showcase' },
        ]}
        selectedId="s1"
        emptyText="暂无风格"
        headerActions={<button type="button">管理模板</button>}
        onSelect={onSelect}
        onClose={onClose}
      />,
    )

    const dialog = screen.getByRole('dialog', { name: '选择风格' })
    expect(within(dialog).getByText('管理模板')).toBeTruthy()
    expect(within(dialog).getAllByRole('button', { pressed: true })).toHaveLength(1)

    fireEvent.click(within(dialog).getByRole('tab', { name: '我的模板' }))
    expect(within(dialog).getByText('暂无风格')).toBeTruthy()

    rerender(
      <StylePickerModal
        open
        title="选择风格"
        closeLabel="关闭"
        categoriesLabel="风格分类"
        categories={[]}
        items={[]}
        selectedId={null}
        onSelect={onSelect}
        onClose={onClose}
      />,
    )

    rerender(
      <StylePickerModal
        open
        title="选择风格"
        closeLabel="关闭"
        categoriesLabel="风格分类"
        categories={[{ id: 'talking', label: '种草口播' }]}
        items={[{ id: 's1', title: '口播推荐种草视频', category: 'talking' }]}
        selectedId="s1"
        onSelect={onSelect}
        onClose={onClose}
      />,
    )
    fireEvent.click(within(dialog).getByText('口播推荐种草视频'))
    expect(onSelect).toHaveBeenCalledWith('s1')
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe('StudioControlBar & StudioModeSwitcher', () => {
  it('opens Creation Type options, closes on Escape, switches modes, and renders parameter badges', () => {
    const onSelect = vi.fn()
    const onModel = vi.fn()
    render(
      <StudioControlBar>
        <StudioModeSwitcher
          headingLabel="创作类型"
          triggerLabel="切换创作类型"
          activeLabel="视频生成"
          activeIcon="video"
          selectedId="generate-video"
          options={[
            { id: 'generate-video', label: '视频生成', icon: 'video' },
            { id: 'image2', label: '图片生成', icon: 'image' },
            { id: 'agent', label: 'Agent 模式', icon: 'agent' },
          ]}
          onSelect={onSelect}
        />
        <StudioControlButton
          label="模型"
          icon={<span aria-hidden="true">M</span>}
          accentIcon
          spark
          tag="实验"
          cornerBadge="+5"
          expanded={false}
          collapsible
          onClick={onModel}
        >
          Seedance 2.5
        </StudioControlButton>
        <StudioControlButton label="禁用参数" disabled onClick={onModel}>
          锁定
        </StudioControlButton>
        <StudioControlButton label="固定时长" tone="secondary">
          10s
        </StudioControlButton>
      </StudioControlBar>,
    )

    const trigger = screen.getByRole('button', { name: '切换创作类型' })
    fireEvent.click(trigger)
    expect(screen.getByText('创作类型')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('创作类型')).toBeNull()

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '图片生成' }))
    expect(onSelect).toHaveBeenCalledWith('image2')

    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    expect(onModel).toHaveBeenCalledOnce()
    expect(screen.getByText('+5')).toBeTruthy()
    expect((screen.getByRole('button', { name: '禁用参数' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '固定时长' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
