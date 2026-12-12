<?php

abstract class BaseModel
{
    protected $db;
    protected $table;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    public function create($data)
    {
        if (empty($data)) {
            return false;
        }

        $fields = array_keys($data);

        $placeholders = implode(
            ',',
            array_fill(0, count($fields), '?')
        );

        $sql = "INSERT INTO {$this->table} ("
            . implode(',', $fields)
            . ") VALUES ($placeholders)";

        $stmt = $this->db->prepare($sql);

        return $stmt->execute(array_values($data));
    }

    public function getAll()
    {
        $sql = "SELECT * FROM {$this->table}
                ORDER BY id DESC";

        return $this->db
            ->getConnection()
            ->query($sql)
            ->fetchAll();
    }

    public function getById($id)
    {
        $sql = "SELECT * FROM {$this->table}
                WHERE id = ?";

        $stmt = $this->db->prepare($sql);
        $stmt->execute([$id]);

        return $stmt->fetch() ?: null;
    }

    public function update($id, $data)
    {
        if (empty($data)) {
            return false;
        }

        $set = [];

        foreach (array_keys($data) as $field) {
            $set[] = "$field = ?";
        }

        $sql = "UPDATE {$this->table} SET "
            . implode(',', $set)
            . " WHERE id = ?";

        $values = array_merge(
            array_values($data),
            [$id]
        );

        $stmt = $this->db->prepare($sql);

        return $stmt->execute($values);
    }

    public function delete($id)
    {
        $sql = "DELETE FROM {$this->table}
                WHERE id = ?";

        $stmt = $this->db->prepare($sql);

        return $stmt->execute([$id]);
    }
}