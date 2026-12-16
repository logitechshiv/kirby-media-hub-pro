<?php

namespace Kirbycode\MediaHub\Fields;

use Kirby\Cms\App;
use Kirby\Data\Yaml;
use Kirby\Form\Field\ValueField;
use Kirby\Form\Mixin;

/**
 * Kirby 6+ version of the MediaHub picker field.
 * For Kirby 4/5, see MediaHubPickerFieldLegacy.php.
 */
class MediaHubPickerField extends ValueField
{
    use Mixin\Label;
    use Mixin\Help;
    use Mixin\Disabled;
    use Mixin\Required;

    protected string $accept   = '';
    protected bool   $multiple = true;
    protected mixed  $value    = [];

    public function __construct(mixed ...$args)
    {
        parent::__construct(...$args);
        $this->accept   = $args['accept']   ?? '';
        $this->multiple = (bool)($args['multiple'] ?? true);
    }

    public function emptyValue(): mixed
    {
        return [];
    }

    public function fill(mixed $value): static
    {
        if (empty($value)) {
            $this->value = [];
            return $this;
        }

        $kirby = App::instance();

        if (is_array($value)) {
            $refs = [];
            foreach ($value as $item) {
                if (is_array($item) && !empty($item['uuid'])) {
                    $refs[] = $item['uuid'];
                } elseif (is_string($item) && trim($item) !== '') {
                    $refs[] = trim($item);
                }
            }
        } else {
            $refs = Yaml::decode((string) $value);
            if (!is_array($refs)) {
                $this->value = [];
                return $this;
            }
        }

        $slug   = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
        $result = [];

        foreach ($refs as $ref) {
            if (!is_string($ref) || trim($ref) === '') {
                continue;
            }
            if (!str_starts_with($ref, 'file://')) {
                continue;
            }

            $file = $kirby->file($ref);
            if (!$file) {
                continue;
            }

            $parentId = $file->parent()->id();
            if ($parentId !== $slug && !str_starts_with($parentId, $slug . '/')) {
                continue;
            }

            $thumb = null;
            if ($file->type() === 'image') {
                try {
                    $thumb = $file->thumb(['width' => 400])->url();
                } catch (\Throwable) {
                    $thumb = $file->url();
                }
            }

            $result[] = [
                'uuid'     => $ref,
                'filename' => $file->filename(),
                'url'      => $file->url(),
                'thumb'    => $thumb,
                'type'     => $file->type(),
                'title'    => \Kirbycode\MediaHub\Api\Helpers::fileTitle($file),
                'alt'      => (string) $file->content()->get('alt')->value(),
                'focus'    => (string) $file->content()->get('focus')->value(),
            ];
        }

        $this->value = $result;
        return $this;
    }

    /**
     * Gets the file list of the Panel field, but also the stored YAML: Kirby
     * publishes a draft by submitting its stored content.
     */
    public function submit(mixed $value): static
    {
        return $this->fill($value);
    }

    public function toFormValue(): mixed
    {
        return $this->value ?? [];
    }

    public function toStoredValue(): mixed
    {
        if (empty($this->value)) {
            return null;
        }

        $kirby = App::instance();
        $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
        $uuids = [];

        foreach ((array) $this->value as $item) {
            $uuid = null;
            if (is_array($item) && !empty($item['uuid'])) {
                $uuid = (string) $item['uuid'];
            } elseif (is_string($item) && trim($item) !== '') {
                $uuid = trim($item);
            }

            if (!$uuid || !str_starts_with($uuid, 'file://')) {
                continue;
            }

            $file = $kirby->file($uuid);
            if (!$file) {
                continue;
            }

            $parentId = $file->parent()->id();
            if ($parentId !== $slug && !str_starts_with($parentId, $slug . '/')) {
                continue;
            }

            $uuids[] = $uuid;
        }

        if (empty($uuids)) {
            return null;
        }

        return Yaml::encode(array_values(array_unique($uuids)));
    }

    public function props(): array
    {
        return [
            ...parent::props(),
            'accept'   => $this->accept,
            'multiple' => $this->multiple,
            'value'    => $this->toFormValue(),
        ];
    }
}
